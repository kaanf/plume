// Acquisition on X's rewritten web client ("x-web").
//
// That client's page has none of the markup dom-to-ast reads (no
// article[role="article"], no data-testid, no <time>), so on it a single
// export asks X for the post instead: the same TweetDetail query the page
// itself makes, sent from this content script with the user's own session, then
// mapped by the GraphQL mappers Auto Full/Auto Fast already use. An Article's
// body comes from a second query, ArticleByTweetId.
//
// Nothing leaves the browser except these requests to X, which the page makes
// anyway. They need no extra permission: the content script runs on x.com and
// api.x.com accepts its cookies.

import type { ExtractedContent } from '../types/messages';
import type { TweetNode } from '../ast/types';
import { docToExtracted } from '../shared/extracted-content';
import { jsonToAst } from '../graphql/json-to-ast';
import {
  flattenTweetDetail,
  tweetDetailEmbeddedTweetIds,
  tweetDetailFocalTweetNode,
  tweetDetailToDocument,
} from '../graphql/tweet-detail';
import { mergeXWebArticle, normalizeXWebTweetDetail } from '../graphql/x-web-normalize';
import { extractTweetId } from './dom';
import { normalizeStatusUrl } from './status-url';

const API = 'https://api.x.com/graphql';

// The web client's own app token: a constant in X's public script, the same
// for every visitor. It names the client, not the user. The user's session is
// the cookies plus the csrf header.
const WEB_BEARER =
  'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

type QueryName = 'TweetDetail' | 'ArticleByTweetId';

// Persisted-query ids as of December 2026. X changes them with its releases,
// so these are only the last resort: an id seen in the page's own requests
// wins, then one found earlier in X's scripts (kept in storage).
const DEFAULT_QUERY_IDS: Record<QueryName, string> = {
  TweetDetail: 'KgLDclTjGkTlLV7gznkpcA',
  ArticleByTweetId: 'bmC5VmRgzWUQZWgha8AHyw',
};
const QUERY_IDS_KEY = 'xweb_query_ids';

// Relay sends these feature switches with every TweetDetail. Used when the
// page has not made a TweetDetail request of its own to copy them from.
const DEFAULT_TWEET_DETAIL_VARIABLES: Record<string, unknown> = {
  rankingMode: null,
  referrer: null,
  __relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider: true,
  __relay_internal__pv__xclientsfeaturestranslationgroktranslatedpostenabledrelayprovider: true,
  __relay_internal__pv__replydownvoteenabledrelayprovider: false,
  __relay_internal__pv__xclientsfeaturestweetcomponentspostctapostctafetchenabledrelayprovider: true,
  __relay_internal__pv__xclientsfeaturestweetcomponentsgrokanalyzepostrelayprovider: true,
  __relay_internal__pv__xclientsfeaturestranslationnoteautotranslationenabledrelayprovider: true,
  __relay_internal__pv__liveeventpostcontextenabledrelayprovider: true,
  __relay_internal__pv__xclientsfeaturestweetsportspostcontextenabledrelayprovider: true,
  __relay_internal__pv__timelineuserbioautotranslationrelayprovider: true,
};

// Posts embedded in one Article that get their own request.
const MAX_ARTICLE_EMBEDS = 20;

export const X_WEB_LOGIN_NEEDED = 'Log in to X, then try again.';

function resourceUrls(): string[] {
  return performance.getEntriesByType('resource').map((e) => e.name);
}

// The page's most recent request for this query, if it made one.
function observedRequest(name: QueryName): { id: string; variables: Record<string, unknown> } | null {
  const re = new RegExp(`/graphql/([\\w-]+)/${name}(?:\\?|$)`);
  for (const url of resourceUrls().reverse()) {
    const id = re.exec(url)?.[1];
    if (!id) continue;
    try {
      const variables = JSON.parse(new URL(url).searchParams.get('variables') ?? '{}') as Record<string, unknown>;
      return { id, variables };
    } catch {
      return { id, variables: {} };
    }
  }
  return null;
}

function storedQueryIds(): Promise<Partial<Record<QueryName, string>>> {
  return new Promise((resolve) => {
    chrome.storage.local.get(QUERY_IDS_KEY, (r) => {
      void chrome.runtime.lastError;
      resolve((r?.[QUERY_IDS_KEY] as Partial<Record<QueryName, string>> | undefined) ?? {});
    });
  });
}

// Find a query's id in X's scripts, where each persisted query is declared as
// params:{id:`…`,metadata:{},name:`TweetDetail`,…}. Only run after a request
// with the known id failed: it reads every script the page loaded.
export function queryIdInScript(source: string, name: string): string | null {
  const re = new RegExp('id:[`"\']([\\w-]{16,32})[`"\'],metadata:\\{[^}]*\\},name:[`"\']' + name + '[`"\']');
  return re.exec(source)?.[1] ?? null;
}

async function scanScriptsForQueryId(name: QueryName): Promise<string | null> {
  const urls = new Set<string>();
  for (const el of document.querySelectorAll<HTMLScriptElement>('script[src*="/x-web/"]')) urls.add(el.src);
  for (const el of document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"][href*="/x-web/"]')) urls.add(el.href);
  for (const url of resourceUrls()) if (/\/x-web\/.*\.js(?:\?|$)/.test(url)) urls.add(url);

  for (const url of urls) {
    try {
      const id = queryIdInScript(await (await fetch(url)).text(), name);
      if (id) return id;
    } catch {
      // One unreadable script must not end the search.
    }
  }
  return null;
}

class XWebHttpError extends Error {
  constructor(readonly status: number) {
    super(status === 429 ? 'X is rate-limiting this account. Wait a few minutes, then try again.' : `X answered ${status}.`);
  }
}

async function request(name: QueryName, id: string, variables: Record<string, unknown>): Promise<unknown> {
  const csrf = /(?:^|; )ct0=([^;]+)/.exec(document.cookie)?.[1];
  if (!csrf) throw new Error(X_WEB_LOGIN_NEEDED);
  const res = await fetch(`${API}/${id}/${name}?variables=${encodeURIComponent(JSON.stringify(variables))}`, {
    credentials: 'include',
    headers: {
      authorization: WEB_BEARER,
      'x-twitter-auth-type': 'OAuth2Session',
      'x-csrf-token': csrf,
    },
  });
  if (res.status === 401) throw new Error(X_WEB_LOGIN_NEEDED);
  if (!res.ok) throw new XWebHttpError(res.status);
  const json = (await res.json()) as { data?: unknown; errors?: { message?: string }[] };
  if (!json.data && json.errors?.length) {
    throw new Error(`X answered with an error: ${json.errors.map((e) => e.message).join('; ')}`);
  }
  return json;
}

async function query(name: QueryName, variables: Record<string, unknown>): Promise<unknown> {
  const stored = await storedQueryIds();
  const id = observedRequest(name)?.id ?? stored[name] ?? DEFAULT_QUERY_IDS[name];
  try {
    return await request(name, id, variables);
  } catch (err) {
    // A 4xx other than auth and rate limit is what a retired query id gets.
    const retired = err instanceof XWebHttpError && err.status >= 400 && err.status < 500 && err.status !== 429 && err.status !== 403;
    if (!retired) throw err;
    const fresh = await scanScriptsForQueryId(name);
    if (!fresh || fresh === id) throw err;
    chrome.storage.local.set({ [QUERY_IDS_KEY]: { ...stored, [name]: fresh } });
    return request(name, fresh, variables);
  }
}

// The popup asks for a preview when it opens, and the export that follows
// wants the same response: keep the last few for a short while.
const DETAIL_TTL_MS = 90_000;
const detailCache = new Map<string, { at: number; json: unknown }>();

async function fetchTweetDetail(tweetId: string): Promise<unknown> {
  const hit = detailCache.get(tweetId);
  if (hit && Date.now() - hit.at < DETAIL_TTL_MS) return hit.json;
  const json = await requestTweetDetail(tweetId);
  if (detailCache.size >= 8) detailCache.delete(detailCache.keys().next().value as string);
  detailCache.set(tweetId, { at: Date.now(), json });
  return json;
}

async function requestTweetDetail(tweetId: string): Promise<unknown> {
  const observed = observedRequest('TweetDetail')?.variables;
  const variables: Record<string, unknown> = {
    ...DEFAULT_TWEET_DETAIL_VARIABLES,
    ...observed,
    focalTweetId: tweetId,
    withFocalTweet: true,
  };
  delete variables.cursor;
  return normalizeXWebTweetDetail(await query('TweetDetail', variables));
}

function restId(result: unknown): string | undefined {
  const r = (result ?? {}) as { rest_id?: string; tweet?: { rest_id?: string } };
  return r.tweet?.rest_id ?? r.rest_id;
}

function hasArticle(result: unknown): boolean {
  const r = (result ?? {}) as { article?: unknown; tweet?: { article?: unknown } };
  return !!(r.tweet?.article ?? r.article);
}

// The posts an Article embeds, each from its own TweetDetail. One that can't
// be fetched is left out, and the mapper puts a link in its place.
async function fetchEmbeddedTweets(json: unknown, articleTweetId: string): Promise<Map<string, TweetNode>> {
  const embeds = new Map<string, TweetNode>();
  for (const id of tweetDetailEmbeddedTweetIds(json, articleTweetId).slice(0, MAX_ARTICLE_EMBEDS)) {
    try {
      embeds.set(id, tweetDetailFocalTweetNode(await fetchTweetDetail(id), id));
    } catch (err) {
      if (err instanceof XWebHttpError && err.status === 429) break;
    }
  }
  return embeds;
}

// `preview` skips the extra requests an Article needs (its body and embedded
// posts): the popup's card only shows the title.
export async function extractXWeb(opts: { singleTweet?: boolean; preview?: boolean } = {}): Promise<ExtractedContent> {
  const tweetId = extractTweetId();
  const sourceUrl = normalizeStatusUrl(window.location.href) ?? undefined;

  let json = await fetchTweetDetail(tweetId);
  const focal = flattenTweetDetail(json).find((r) => restId(r) === tweetId);
  if (!focal) throw new Error("X didn't return this post. It may be deleted or protected.");

  if (hasArticle(focal) && !opts.preview) {
    json = mergeXWebArticle(json, await query('ArticleByTweetId', { restId: tweetId }), tweetId);
    return docToExtracted(tweetDetailToDocument(json, tweetId, sourceUrl, await fetchEmbeddedTweets(json, tweetId)));
  }
  if (opts.singleTweet) return docToExtracted(jsonToAst(focal, sourceUrl));
  return docToExtracted(tweetDetailToDocument(json, tweetId, sourceUrl));
}
