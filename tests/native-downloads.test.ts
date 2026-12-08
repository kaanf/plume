import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { dataUrlBytes, nativeDownload } from '../src/platform/native-downloads';
import { startFileDownload } from '../src/background/batch-sink';

// Files go to the native app in messages.

type Chrome = Record<string, Record<string, unknown>>;
const chromeGlobal = (globalThis as unknown as { chrome: Chrome }).chrome;
const original = { runtime: { ...chromeGlobal.runtime } };

interface NativeMessage {
  op: string;
  path: string;
  data?: string;
  url?: string;
  append?: boolean;
}

describe('downloads through the native app', () => {
  let sent: NativeMessage[];
  let reply: (m: NativeMessage) => unknown;

  beforeEach(() => {
    sent = [];
    // The app answers with the name it used, here always "<path> (1)".
    reply = (m) => ({ ok: true, path: m.append ? m.path : m.path + ' (1)' });
    chromeGlobal.runtime.sendNativeMessage = async (_app: string, m: NativeMessage) => {
      sent.push(m);
      return reply(m);
    };
  });
  afterEach(() => {
    chromeGlobal.runtime = { ...original.runtime };
  });

  const decode = (b64: string): string => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));

  it('reads both data: URL forms the background builds', () => {
    expect(new TextDecoder().decode(dataUrlBytes('data:text/markdown;charset=utf-8,' + encodeURIComponent('# héllo 日本')))).toBe('# héllo 日本');
    expect([...dataUrlBytes('data:application/zip;base64,' + btoa('PK\x03\x04'))]).toEqual([0x50, 0x4b, 3, 4]);
  });

  it('writes a text file through the app, keeping its subfolder', async () => {
    const r = await nativeDownload({ url: 'data:text/markdown;charset=utf-8,' + encodeURIComponent('# héllo'), filename: 'Plume/post.md' });
    expect(r).toEqual({ downloadId: expect.any(Number) });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ op: 'write', path: 'Plume/post.md' });
    expect(decode(sent[0].data!)).toBe('# héllo');
  });

  it('sends a large file in chunks that append to the name the app chose', async () => {
    const bytes = new Uint8Array(2 * 1024 * 1024).map((_, i) => i % 251);
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    await nativeDownload({ url: 'data:application/zip;base64,' + btoa(binary), filename: 'big.zip' });

    expect(sent.length).toBeGreaterThan(1);
    expect(sent[0].append).toBeUndefined();
    expect(sent.slice(1).every((m) => m.append === true && m.path === 'big.zip (1)')).toBe(true);
    const joined = sent.map((m) => atob(m.data!)).join('');
    expect(joined.length).toBe(bytes.length);
    expect(joined).toBe(binary);
  });

  it('passes a media URL on instead of its bytes', async () => {
    await nativeDownload({ url: 'https://pbs.twimg.com/media/a.jpg', filename: 'media/a.jpg' });
    expect(sent).toEqual([{ op: 'fetch', path: 'media/a.jpg', url: 'https://pbs.twimg.com/media/a.jpg' }]);
  });

  it('answers with an error, not a rejection, when the app refuses or is missing', async () => {
    reply = () => ({ ok: false, error: 'invalid path' });
    expect(await nativeDownload({ url: 'data:text/plain,x', filename: 'a.txt' })).toEqual({
      error: expect.stringContaining('invalid path'),
    });
    chromeGlobal.runtime.sendNativeMessage = async () => {
      throw new Error('no native app');
    };
    expect(await nativeDownload({ url: 'data:text/plain,x', filename: 'a.txt' })).toEqual({
      error: expect.stringContaining('no native app'),
    });
  });

  it('is what startFileDownload uses, and the batch throttle is released once written', async () => {
    let ended = 0;
    const r = await startFileDownload({ url: 'data:text/plain,x', filename: 'a.txt' }, () => ended++);
    expect(r).toEqual({ downloadId: expect.any(Number) });
    expect(ended).toBe(1);

    reply = () => ({ ok: false, error: 'disk full' });
    const failed = await startFileDownload({ url: 'data:text/plain,x', filename: 'a.txt' }, () => ended++);
    expect('error' in failed).toBe(true);
    expect(ended).toBe(1);
  });
});
