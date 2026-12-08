// File downloads. Safari Web Extensions have no downloads API, so the
// background hands each file to the native app extension over
// runtime.sendNativeMessage, and that writes it under ~/Downloads
// (safari/plume/plume Extension/SafariWebExtensionHandler.swift). Subfolders
// in `filename` are kept.
//
// Text and archives arrive here as data: URLs and travel as base64 in chunks. Media URLs are passed on as URLs: the native
// side fetches them itself, so their bytes never cross the message channel.

// Safari ignores the application id (messages always go to the app that
// contains the extension) but the API requires one.
const NATIVE_APP_ID = 'com.kaanf.plume';

// Raw bytes per message; a multiple of 3, so every chunk is whole base64.
const CHUNK_BYTES = 3 * 256 * 1024;

interface NativeReply {
  ok?: boolean;
  path?: string;
  error?: string;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const STEP = 0x8000;
  for (let i = 0; i < bytes.length; i += STEP) {
    binary += String.fromCharCode(...bytes.subarray(i, i + STEP));
  }
  return btoa(binary);
}

// The bytes of a data: URL, for the two forms the background builds:
// `;base64,` (archives) and percent-encoded UTF-8 (text).
export function dataUrlBytes(url: string): Uint8Array {
  const comma = url.indexOf(',');
  if (!url.startsWith('data:') || comma < 0) throw new Error('Not a data: URL');
  const payload = url.slice(comma + 1);
  if (/;base64$/i.test(url.slice(0, comma))) {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  return new TextEncoder().encode(decodeURIComponent(payload));
}

async function send(message: Record<string, unknown>): Promise<string> {
  const reply = (await chrome.runtime.sendNativeMessage(NATIVE_APP_ID, message)) as NativeReply | undefined;
  if (!reply?.ok || typeof reply.path !== 'string') {
    throw new Error(reply?.error || 'The Plume app did not answer');
  }
  return reply.path;
}

let nextId = 1;

export interface FileDownload {
  // A data: URL carrying the file, or an https URL of media on X's CDN.
  url: string;
  // Path under ~/Downloads; may contain subfolders.
  filename?: string;
}

// Never rejects. Resolves once the file is fully written.
export async function nativeDownload(
  options: FileDownload
): Promise<{ downloadId: number } | { error: string }> {
  try {
    const path = options.filename || 'plume-download';
    if (options.url.startsWith('data:')) {
      const bytes = dataUrlBytes(options.url);
      // The first chunk creates the file and may rename it to avoid an
      // existing one; the rest append to the name that came back.
      let written = await send({ op: 'write', path, data: toBase64(bytes.subarray(0, CHUNK_BYTES)) });
      for (let at = CHUNK_BYTES; at < bytes.length; at += CHUNK_BYTES) {
        written = await send({
          op: 'write',
          path: written,
          data: toBase64(bytes.subarray(at, at + CHUNK_BYTES)),
          append: true,
        });
      }
    } else {
      await send({ op: 'fetch', path, url: options.url });
    }
    return { downloadId: nextId++ };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { error: `${chrome.i18n.getMessage('download_failed') || 'Download failed.'} (${reason})` };
  }
}
