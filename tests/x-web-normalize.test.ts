import { describe, it, expect } from 'vitest';
import { mergeXWebArticle, normalizeXWebTweet, normalizeXWebTweetDetail } from '../src/graphql/x-web-normalize';
import { tweetDetailToDocument } from '../src/graphql/tweet-detail';
import { jsonToTweetNode } from '../src/graphql/json-to-ast';
import { renderMarkdown } from '../src/ast/render-markdown';
import { queryIdInScript } from '../src/content/x-web';

// The shapes below follow real api.x.com responses of X's rewritten web
// client (December 2026), cut down to the fields the mappers read.

const user = (name: string, handle: string) => ({
  user_results: {
    result: {
      __typename: 'User',
      core: { name, screen_name: handle },
      avatar: { image_url: `https://pbs.twimg.com/profile_images/1/${handle}_normal.jpg` },
      verification: { is_blue_verified: true },
    },
  },
});

function xWebTweet(id: string, handle: string, text: string, extra: Record<string, unknown> = {}) {
  return {
    __typename: 'Tweet',
    rest_id: id,
    core: user(handle.toUpperCase(), handle),
    counts: { bookmark_count: 8, favorite_count: 445, quote_count: 1, reply_count: 8, retweet_count: 2 },
    details: { created_at_ms: 1768275291000, display_text_range: [0, text.length], full_text: text, hashtag_entities: [], cashtag_entities: [] },
    legacy: { conversation_id_str: '1', lang: 'en' },
    media_entities2: [],
    mention_entities: [],
    url_entities: [],
    views: { count: '221200' },
    ...extra,
  };
}

const item = (tweet: unknown) => ({ __typename: 'TimelineTweet', tweet_results: { rest_id: (tweet as { rest_id: string }).rest_id, result: tweet } });
const entry = (tweet: unknown) => ({
  entry_id: `tweet-${(tweet as { rest_id: string }).rest_id}`,
  content: { __typename: 'TimelineTimelineItem', content: item(tweet) },
});
const moduleEntry = (id: string, tweets: unknown[]) => ({
  entry_id: `conversationthread-${id}`,
  content: {
    __typename: 'TimelineTimelineModule',
    items: tweets.map((t) => ({ entry_id: `conversationthread-${id}-tweet`, item: { __typename: 'TimelineTimelineItem', content: item(t) } })),
  },
});
const tweetDetail = (entries: unknown[]) => ({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        { __typename: 'TimelineClearCache' },
        { __typename: 'TimelineAddEntries', entries: [...entries, { entry_id: 'cursor-bottom-1', content: { __typename: 'TimelineTimelineCursor', cursor_type: 'Bottom', value: 'abc' } }] },
      ],
    },
  },
});

describe('x-web tweet → older shape', () => {
  it('carries text, date, author, counts, and views', () => {
    const node = jsonToTweetNode(normalizeXWebTweet(xWebTweet('10', 'alice', 'Hello & welcome')));
    expect(node.tweetId).toBe('10');
    expect(node.author).toMatchObject({ name: 'ALICE', handle: 'alice', verified: true });
    expect(node.date).toBe('2026-01-13T03:34:51.000Z');
    expect(node.text).toEqual([{ type: 'text', value: 'Hello & welcome' }]);
    expect(node.engagement).toEqual({ replies: 8, reposts: 3, likes: 445, bookmarks: 8, views: 221200 });
  });

  it('maps links, mentions, and media, and drops the media t.co from the text', () => {
    const text = 'Read https://t.co/abc by @bob https://t.co/img';
    const node = jsonToTweetNode(
      normalizeXWebTweet(
        xWebTweet('11', 'alice', text, {
          url_entities: [{ url: 'https://t.co/abc', expanded_url: 'https://example.com/a', display_url: 'example.com/a', indices: [5, 21] }],
          mention_entities: [{ screen_name: 'bob', indices: [25, 29] }],
          media_entities2: [
            { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/AAA.jpg', url: 'https://t.co/img', indices: [30, 46] },
            {
              type: 'video',
              media_url_https: 'https://pbs.twimg.com/amplify_video_thumb/1/img/poster.jpg',
              indices: [30, 46],
              video_info: { variants: [{ content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/a.m3u8' }, { bitrate: 832000, content_type: 'video/mp4', url: 'https://video.twimg.com/amplify_video/1/vid/avc1/640x360/a.mp4' }] },
            },
          ],
        })
      )
    );
    expect(node.text).toEqual([
      { type: 'text', value: 'Read ' },
      { type: 'link', url: 'https://example.com/a', children: [{ type: 'text', value: 'example.com/a' }] },
      { type: 'text', value: ' by ' },
      { type: 'entity', kind: 'mention', value: 'bob', url: 'https://x.com/bob' },
    ]);
    expect(node.media).toEqual([
      { kind: 'image', url: 'https://pbs.twimg.com/media/AAA?format=jpg&name=large' },
      { kind: 'video', url: 'https://video.twimg.com/amplify_video/1/vid/avc1/640x360/a.mp4', posterUrl: 'https://pbs.twimg.com/amplify_video_thumb/1/img/poster.jpg' },
    ]);
  });

  it('uses the long-form text of a note tweet', () => {
    const node = jsonToTweetNode(
      normalizeXWebTweet(
        xWebTweet('12', 'alice', 'Short preview…', {
          note_tweet: { note_tweet_results: { result: { text: 'The whole long post.', entity_set: { urls: [], user_mentions: [], hashtags: [], symbols: [] } } } },
        })
      )
    );
    expect(node.text).toEqual([{ type: 'text', value: 'The whole long post.' }]);
  });

  it('keeps the quoted post but not the stub of what that post quotes', () => {
    const inner = { __typename: 'Tweet', rest_id: '1', core: user('X', 'x') };
    const quoted = xWebTweet('20', 'carol', 'Quoted words', { quoted_tweet_results: { result: inner } });
    const node = jsonToTweetNode(normalizeXWebTweet(xWebTweet('13', 'alice', 'Look', { quoted_tweet_results: { result: quoted } })));
    expect(node.quotedTweet?.author.handle).toBe('carol');
    expect(node.quotedTweet?.text).toEqual([{ type: 'text', value: 'Quoted words' }]);
    expect(node.quotedTweet?.quotedTweet).toBeUndefined();
  });

  it('leaves a tweet in the older shape as it is', () => {
    const old = { rest_id: '1', legacy: { full_text: 'old', created_at: 'Mon Jan 12 16:31:52 +0000 2026' } };
    expect(normalizeXWebTweet(old)).toBe(old);
  });
});

describe('x-web TweetDetail → Document', () => {
  it('exports a self-thread from the post and its continuation module', () => {
    const json = normalizeXWebTweetDetail(
      tweetDetail([
        entry(xWebTweet('100', 'alice', 'One')),
        moduleEntry('101', [xWebTweet('101', 'alice', 'Two'), xWebTweet('102', 'alice', 'Three')]),
        moduleEntry('200', [xWebTweet('200', 'bob', 'A reply')]),
      ])
    );
    const doc = tweetDetailToDocument(json, '100');
    expect(doc.metadata.type).toBe('thread');
    expect(doc.body.type === 'thread' && doc.body.tweets.map((t) => t.tweetId)).toEqual(['100', '101', '102']);
  });

  it('puts the post a reply answers above it', () => {
    const reply = xWebTweet('300', 'bob', 'I agree', {
      reply_to_results: { rest_id: '100' },
      reply_to_user_results: { result: { core: { screen_name: 'alice' } } },
    });
    const doc = tweetDetailToDocument(normalizeXWebTweetDetail(tweetDetail([entry(xWebTweet('100', 'alice', 'One')), entry(reply)])), '300');
    expect(doc.metadata.type).toBe('tweet');
    expect(doc.context?.map((t) => t.tweetId)).toEqual(['100']);
  });

  const articleTweet = xWebTweet('400', 'alice', 'https://t.co/art', {
    url_entities: [{ url: 'https://t.co/art', expanded_url: 'http://x.com/i/article/999', display_url: 'x.com/i/article/999', indices: [0, 16] }],
    article: {
      article_results: {
        result: {
          __typename: 'ArticleEntity',
          rest_id: '999',
          title: 'A title',
          preview_text: 'First words',
          cover_media_results: { result: { media_info: { original_img_url: 'https://pbs.twimg.com/media/COVER.jpg' } } },
        },
      },
    },
  });
  const articleBody = {
    data: {
      tweet_result_by_rest_id: {
        rest_id: '400',
        result: {
          __typename: 'Tweet',
          article: {
            article_results: {
              result: {
                __typename: 'ArticleEntity',
                title: 'A title',
                content_state: {
                  blocks: [
                    { type: 'header-two', text: 'Part one', inline_style_ranges: [{ offset: 0, length: 8, style: 'Bold' }], entity_ranges: [] },
                    { type: 'unstyled', text: 'Plain and bold with a link.', inline_style_ranges: [{ offset: 10, length: 4, style: 'Bold' }], entity_ranges: [{ key: 1, offset: 22, length: 4 }] },
                    { type: 'atomic', text: ' ', inline_style_ranges: [], entity_ranges: [{ key: 0, offset: 0, length: 1 }] },
                    { type: 'atomic', text: ' ', inline_style_ranges: [], entity_ranges: [{ key: 2, offset: 0, length: 1 }] },
                    { type: 'ordered-list-item', text: 'First', inline_style_ranges: [], entity_ranges: [] },
                    { type: 'blockquote', text: 'Quoted', inline_style_ranges: [], entity_ranges: [] },
                  ],
                  entity_map: [
                    { key: '0', value: { type: 'DIVIDER', data: {} } },
                    { key: '1', value: { type: 'LINK', data: { url: 'https://example.com' } } },
                    { key: '2', value: { type: 'MEDIA', data: { media_items: [{ media_category: 'DraftTweetImage', media_id: '77' }] } } },
                  ],
                },
                media_entities: [{ media_id: '77', media_info: { original_img_url: 'https://pbs.twimg.com/media/BODY.jpg' } }],
              },
            },
          },
        },
      },
    },
  };

  it('exports an Article as a labelled stub when only TweetDetail is at hand', () => {
    const doc = tweetDetailToDocument(normalizeXWebTweetDetail(tweetDetail([entry(articleTweet)])), '400');
    expect(doc.metadata).toMatchObject({ type: 'article', title: 'A title', tweetId: '400' });
    expect(renderMarkdown(doc)).toContain('Read the full article on X');
  });

  it('exports the whole Article once its body is merged in', () => {
    const json = mergeXWebArticle(normalizeXWebTweetDetail(tweetDetail([entry(articleTweet)])), articleBody, '400');
    const doc = tweetDetailToDocument(json, '400', 'https://x.com/alice/status/400');
    const md = renderMarkdown(doc);
    expect(doc.metadata).toMatchObject({ type: 'article', title: 'A title', sourceUrl: 'https://x.com/alice/status/400', date: '2026-01-13T03:34:51.000Z' });
    expect(md).toContain('![Banner](https://pbs.twimg.com/media/COVER?format=jpg&name=large)');
    expect(md).toContain('## Part one');
    expect(md).toContain('Plain and **bold** with a [link](https://example.com).');
    expect(md).toContain('---');
    expect(md).toContain('https://pbs.twimg.com/media/BODY?format=jpg&name=large');
    expect(md).toContain('1. First');
    expect(md).toContain('> Quoted');
    expect(md).not.toContain('Read the full article on X');
  });

  it('leaves the conversation alone when the second response has no article', () => {
    const json = normalizeXWebTweetDetail(tweetDetail([entry(articleTweet)]));
    expect(mergeXWebArticle(json, { data: {} }, '400')).toBe(json);
  });
});

describe('query ids in X scripts', () => {
  it('finds the id declared next to a query name', () => {
    const script = 'x},params:{id:`KgLDclTjGkTlLV7gznkpcA`,metadata:{},name:`TweetDetail`,operationKind:`query`,text:null},y,params:{id:`bmC5VmRgzWUQZWgha8AHyw`,metadata:{},name:`ArticleByTweetId`,operationKind:`query`';
    expect(queryIdInScript(script, 'TweetDetail')).toBe('KgLDclTjGkTlLV7gznkpcA');
    expect(queryIdInScript(script, 'ArticleByTweetId')).toBe('bmC5VmRgzWUQZWgha8AHyw');
    expect(queryIdInScript(script, 'Bookmarks')).toBeNull();
  });
});
