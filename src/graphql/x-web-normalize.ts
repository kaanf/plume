// X's rewritten web client ("x-web", served from abs.twimg.com/x-web/) talks
// to api.x.com/graphql with Relay persisted queries, and its JSON differs from
// the shape json-to-ast.ts and tweet-detail.ts were written for:
//
//   legacy.full_text, created_at, *_count   →  details.*, counts.*
//   legacy.entities / extended_entities     →  url_entities, mention_entities, media_entities2, …
//   quoted_status_result                    →  quoted_tweet_results
//   instruction.type / content.entryType    →  __typename on both
//   content.itemContent                     →  content.content
//   Article content_state in camelCase      →  snake_case (entity_map, entity_ranges, …)
//
// Rather than teach every mapper both dialects, this file rewrites an x-web
// payload into the older shape, and the existing mappers run unchanged. It is
// pure, and a payload already in the older shape passes through as it is.
//
// The field paths were read off real responses (December 2026). Reading is
// defensive: a field this file doesn't know stays where it was.

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asObject = (v: unknown): Json => (isObject(v) ? v : {});

// A tweet in the x-web dialect: its text lives under `details`.
function isXWebTweet(t: Json): boolean {
  return isObject(t.details) || isObject(t.counts) || 'media_entities2' in t || 'quoted_tweet_results' in t;
}

function normalizeUser(raw: unknown): unknown {
  if (!isObject(raw)) return raw;
  const verified = asObject(raw.verification).is_blue_verified;
  return verified === undefined || raw.is_blue_verified !== undefined ? raw : { ...raw, is_blue_verified: verified };
}

function normalizeContentState(raw: unknown): unknown {
  if (!isObject(raw)) return raw;
  const blocks = asArray(raw.blocks).map((b) => {
    if (!isObject(b)) return b;
    return {
      ...b,
      inlineStyleRanges: b.inlineStyleRanges ?? b.inline_style_ranges,
      entityRanges: b.entityRanges ?? b.entity_ranges,
    };
  });
  const entityMap = asArray(raw.entityMap ?? raw.entity_map).map((e) => {
    if (!isObject(e) || !isObject(e.value)) return e;
    const data = asObject(e.value.data);
    return {
      ...e,
      value: {
        ...e.value,
        data: {
          ...data,
          mediaItems:
            data.mediaItems ??
            asArray(data.media_items).map((m) => ({ ...asObject(m), mediaId: asObject(m).mediaId ?? asObject(m).media_id })),
          tweetId: data.tweetId ?? data.tweet_id,
        },
      },
    };
  });
  return { ...raw, blocks, entityMap };
}

function normalizeArticle(raw: unknown): unknown {
  const results = asObject(asObject(raw).article_results);
  const a = results.result;
  if (!isObject(a)) return raw;
  const article: Json = {
    ...a,
    cover_media: a.cover_media ?? asObject(a.cover_media_results).result,
    media_entities:
      a.media_entities ?? asArray(a.media_entities_results).map((m) => asObject(m).result).filter(isObject),
  };
  if (a.content_state !== undefined) article.content_state = normalizeContentState(a.content_state);
  return { ...asObject(raw), article_results: { ...results, result: article } };
}

function tagEntities(raw: unknown): unknown[] {
  return asArray(raw).map((h) => (isObject(h) && h.text === undefined && h.tag !== undefined ? { ...h, text: h.tag } : h));
}

// One tweet result, in either dialect, to the older shape. `quoted` marks a
// tweet reached through a quote: x-web nests only a stub of what *it* quotes,
// which would render as an empty quote, so that level is dropped.
export function normalizeXWebTweet(raw: unknown, quoted = false): unknown {
  if (!isObject(raw)) return raw;
  if (isObject(raw.tweet)) return { ...raw, tweet: normalizeXWebTweet(raw.tweet, quoted) };
  if (!isXWebTweet(raw)) return raw;

  const details = asObject(raw.details);
  const counts = asObject(raw.counts);
  const media = asArray(raw.media_entities2);
  const oldLegacy = asObject(raw.legacy);
  const created = details.created_at_ms;

  const legacy: Json = {
    ...oldLegacy,
    id_str: raw.rest_id,
    full_text: details.full_text,
    display_text_range: details.display_text_range,
    entities: {
      urls: asArray(raw.url_entities),
      user_mentions: asArray(raw.mention_entities),
      hashtags: tagEntities(details.hashtag_entities),
      symbols: tagEntities(details.cashtag_entities),
      media: media.map((m) => ({ indices: asObject(m).indices, url: asObject(m).url })),
    },
    extended_entities: { media },
    ...counts,
  };
  if (created !== undefined && created !== null) {
    const date = new Date(Number(created));
    if (!Number.isNaN(date.getTime())) legacy.created_at = date.toISOString();
  }
  const replyTo = asObject(raw.reply_to_results).rest_id;
  if (typeof replyTo === 'string') {
    legacy.in_reply_to_status_id_str = replyTo;
    const replyUser = asObject(asObject(asObject(raw.reply_to_user_results).result).core).screen_name;
    if (typeof replyUser === 'string') legacy.in_reply_to_screen_name = replyUser;
  }

  const out: Json = { ...raw, legacy };
  const user = asObject(asObject(raw.core).user_results);
  if (isObject(user.result)) {
    out.core = { ...asObject(raw.core), user_results: { ...user, result: normalizeUser(user.result) } };
  }
  const quote = asObject(raw.quoted_tweet_results).result;
  if (!quoted && isObject(quote)) out.quoted_status_result = { result: normalizeXWebTweet(quote, true) };
  if (isObject(raw.article)) out.article = normalizeArticle(raw.article);
  return out;
}

function normalizeItemContent(raw: unknown): unknown {
  if (!isObject(raw)) return raw;
  const results = asObject(raw.tweet_results);
  if (!isObject(results.result)) return raw;
  return { ...raw, tweet_results: { ...results, result: normalizeXWebTweet(results.result) } };
}

function normalizeEntry(raw: unknown): unknown {
  if (!isObject(raw) || !isObject(raw.content)) return raw;
  const c = raw.content;
  const content: Json = { ...c, entryType: c.entryType ?? c.__typename };
  // x-web names the payload `content`; the older shape `itemContent`.
  const item = c.itemContent ?? c.content;
  if (item !== undefined) content.itemContent = normalizeItemContent(item);
  if (Array.isArray(c.items)) {
    content.items = c.items.map((it) => {
      const inner = asObject(asObject(it).item);
      const payload = inner.itemContent ?? inner.content;
      return payload === undefined
        ? it
        : { ...asObject(it), item: { ...inner, itemContent: normalizeItemContent(payload) } };
    });
  }
  return { ...raw, entryId: raw.entryId ?? raw.entry_id, content };
}

// A whole TweetDetail response to the older shape.
export function normalizeXWebTweetDetail(raw: unknown): unknown {
  const data = asObject(asObject(raw).data);
  const conversation = data.threaded_conversation_with_injections_v2;
  if (!isObject(conversation)) return raw;
  const instructions = asArray(conversation.instructions).map((i) => {
    if (!isObject(i)) return i;
    return {
      ...i,
      type: i.type ?? i.__typename,
      ...(Array.isArray(i.entries) ? { entries: i.entries.map(normalizeEntry) } : {}),
    };
  });
  return {
    ...asObject(raw),
    data: { ...data, threaded_conversation_with_injections_v2: { ...conversation, instructions } },
  };
}

// x-web sends an Article's body in a query of its own (ArticleByTweetId), and
// TweetDetail only its title and preview. Put that body on the post `tweetId`
// of an already normalized TweetDetail, where the mappers expect it. Returns
// the TweetDetail unchanged when either side lacks an article.
export function mergeXWebArticle(tweetDetail: unknown, articleByTweetId: unknown, tweetId: string): unknown {
  const fetched = asObject(asObject(asObject(asObject(asObject(articleByTweetId).data).tweet_result_by_rest_id).result).article);
  const fetchedBody = asObject(asObject(normalizeArticle(fetched)).article_results).result;
  if (!isObject(fetchedBody)) return tweetDetail;
  // Only what the second response really carries may replace TweetDetail's fields.
  const body = Object.fromEntries(Object.entries(fetchedBody).filter(([, v]) => v !== undefined));

  const withBody = (t: unknown): unknown => {
    if (!isObject(t)) return t;
    if (isObject(t.tweet)) return { ...t, tweet: withBody(t.tweet) };
    const own = asObject(asObject(t.article).article_results);
    if (t.rest_id !== tweetId || !isObject(own.result)) return t;
    return { ...t, article: { ...asObject(t.article), article_results: { ...own, result: { ...own.result, ...body } } } };
  };
  const inItem = (item: unknown): unknown => {
    const results = asObject(asObject(item).tweet_results);
    return isObject(results.result)
      ? { ...asObject(item), tweet_results: { ...results, result: withBody(results.result) } }
      : item;
  };

  const data = asObject(asObject(tweetDetail).data);
  const conversation = asObject(data.threaded_conversation_with_injections_v2);
  const instructions = asArray(conversation.instructions).map((i) => {
    if (!isObject(i) || !Array.isArray(i.entries)) return i;
    return {
      ...i,
      entries: i.entries.map((e) => {
        const c = asObject(asObject(e).content);
        const content: Json = { ...c };
        if (c.itemContent !== undefined) content.itemContent = inItem(c.itemContent);
        if (Array.isArray(c.items)) {
          content.items = c.items.map((it) => {
            const inner = asObject(asObject(it).item);
            return inner.itemContent === undefined
              ? it
              : { ...asObject(it), item: { ...inner, itemContent: inItem(inner.itemContent) } };
          });
        }
        return { ...asObject(e), content };
      }),
    };
  });
  return {
    ...asObject(tweetDetail),
    data: { ...data, threaded_conversation_with_injections_v2: { ...conversation, instructions } },
  };
}
