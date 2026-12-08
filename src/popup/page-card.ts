// The card at the top of Single export: the post on the current page, as the
// content script sees it. Until it answers, and on any page that isn't a post,
// the card shows the "open a post" hint from the markup.

import type { PagePreviewResponse } from '../types/messages';
import { hostMatches } from '../shared/media';

const card = document.getElementById('page-card');
const avatar = document.getElementById('page-card-avatar');
const nameEl = document.getElementById('page-card-name');
const handleEl = document.getElementById('page-card-handle');
const textEl = document.getElementById('page-card-text');
const kindEl = document.getElementById('page-card-kind');
const mediaEl = document.getElementById('page-card-media');

// X serves each picture in several sizes; the strip needs the smallest.
function thumbUrl(raw: string): string | null {
  if (!hostMatches(raw, 'pbs.twimg.com')) return null;
  const url = new URL(raw);
  if (url.searchParams.has('name')) url.searchParams.set('name', 'small');
  return url.href;
}

// The post's pictures as a strip of up to four cells. With more than four, the
// last cell counts the ones it and the rest stand for.
function showMedia(thumbs: string[], total: number): void {
  if (!mediaEl) return;
  const urls = thumbs.map(thumbUrl).filter((u): u is string => u !== null);
  const shown = total > urls.length ? urls.slice(0, 3) : urls;
  const cells: HTMLElement[] = shown.map((src) => {
    const img = document.createElement('img');
    img.alt = '';
    // A picture that fails to load leaves the strip instead of a broken frame;
    // when none loads, the count goes with them.
    img.addEventListener('error', () => {
      img.remove();
      if (!mediaEl.querySelector('img')) mediaEl.replaceChildren();
    });
    img.src = src;
    return img;
  });
  if (shown.length && total > shown.length) {
    const more = document.createElement('span');
    more.textContent = `+${total - shown.length}`;
    cells.push(more);
  }
  mediaEl.replaceChildren(...cells);
}

function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '').slice(0, 2)).toUpperCase();
}

function show(p: PagePreviewResponse): void {
  if (!card || !p.found) return;
  card.dataset.state = 'found';
  if (nameEl) nameEl.textContent = p.name ?? '';
  if (handleEl) handleEl.textContent = p.handle ? `@${p.handle.replace(/^@/, '')}` : '';
  if (textEl) textEl.textContent = p.text ?? '';
  if (avatar) {
    avatar.textContent = initials(p.name ?? p.handle ?? '');
    if (p.avatarUrl && hostMatches(p.avatarUrl, 'pbs.twimg.com')) {
      const img = document.createElement('img');
      img.alt = '';
      img.addEventListener('load', () => avatar.replaceChildren(img));
      img.src = p.avatarUrl;
    }
  }
  if (kindEl) {
    kindEl.textContent =
      p.type === 'article'
        ? chrome.i18n.getMessage('preview_article') || 'Article'
        : p.type === 'thread'
          ? chrome.i18n.getMessage('preview_thread', [String(p.posts ?? 0)]) || `Thread · ${p.posts ?? 0}`
          : chrome.i18n.getMessage('preview_post') || 'Post';
  }
  showMedia(p.thumbs ?? [], (p.images ?? 0) + (p.videos ?? 0));
}

export async function initPageCard(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !hostMatches(tab.url || '', 'x.com', 'www.x.com') || !(tab.url || '').includes('/status/')) return;
  chrome.tabs.sendMessage(tab.id, { action: 'PLUME_PREVIEW' }, (response?: PagePreviewResponse) => {
    // No content script in the tab (an old page after an update): keep the hint.
    if (chrome.runtime.lastError || !response) return;
    show(response);
  });
}
