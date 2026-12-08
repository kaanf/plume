// What the popup shows about the page before the user exports it: who wrote
// the post, how it starts, and what it carries. Best effort: the popup works
// without it, so every failure answers { found: false }.

import type { Document, InlineNode } from '../ast/types';
import type { PagePreviewResponse } from '../types/messages';
import { collectMedia } from '../ast/collect-media';
import { domToAst } from './dom-to-ast';
import { isXWebClient } from './dom';
import { extractXWeb } from './x-web';

function plainText(nodes: InlineNode[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case 'text':
        case 'inlineCode':
          return n.value;
        case 'entity':
          return (n.kind === 'mention' ? '@' : n.kind === 'hashtag' ? '#' : '$') + n.value;
        case 'break':
          return ' ';
        default:
          return plainText(n.children);
      }
    })
    .join('');
}

export function summarize(doc: Document): PagePreviewResponse {
  const { author, type, title } = doc.metadata;
  const tweets = doc.body.type === 'thread' ? doc.body.tweets : doc.body.type === 'tweet' ? [doc.body] : [];
  const media = collectMedia(doc);
  return {
    found: true,
    type,
    name: author.name,
    handle: author.handle,
    ...(author.avatarUrl ? { avatarUrl: author.avatarUrl } : {}),
    text: (type === 'article' ? title ?? '' : plainText(tweets[0]?.text ?? [])).replace(/\s+/g, ' ').trim().slice(0, 280),
    posts: tweets.length,
    images: media.filter((m) => m.kind === 'image').length,
    videos: media.filter((m) => m.kind !== 'image').length,
    thumbs: media
      .map((m) => (m.kind === 'image' ? m.url : m.posterUrl))
      .filter((url): url is string => !!url)
      .slice(0, 4),
  };
}

export async function pagePreview(): Promise<PagePreviewResponse> {
  if (!window.location.pathname.includes('/status/')) return { found: false };
  try {
    // X's rewritten client: the same TweetDetail an export uses, kept for it.
    // Elsewhere: only what is on screen now, without scrolling the page.
    const doc = isXWebClient() ? (await extractXWeb({ preview: true })).body : domToAst({ singleTweet: true });
    return doc ? summarize(doc) : { found: false };
  } catch {
    return { found: false };
  }
}
