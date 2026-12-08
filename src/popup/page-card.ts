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
const statsEl = document.getElementById('page-card-stats');

const ICONS = {
  posts: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  images: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21',
  videos: 'M4 5h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM22 7l-5 5 5 5V7z',
};

function stat(icon: keyof typeof ICONS, label: string): HTMLElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[icon]);
  svg.append(path);
  const el = document.createElement('span');
  el.className = 'page-card-stat';
  el.append(svg, label);
  return el;
}

// "1 image" / "6 images": one key per form, so each locale words both.
function count(n: number, one: string, many: string, oneFallback: string, manyFallback: string): string {
  return n === 1
    ? chrome.i18n.getMessage(one) || oneFallback
    : chrome.i18n.getMessage(many, [String(n)]) || manyFallback.replace('$1', String(n));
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
  if (!statsEl) return;
  const kind =
    p.type === 'article'
      ? chrome.i18n.getMessage('preview_article') || 'Article'
      : p.type === 'thread'
        ? chrome.i18n.getMessage('preview_thread', [String(p.posts ?? 0)]) || `Thread · ${p.posts ?? 0} posts`
        : chrome.i18n.getMessage('preview_post') || 'Post';
  const stats = [stat('posts', kind)];
  if (p.images) stats.push(stat('images', count(p.images, 'preview_image_one', 'preview_images', '1 image', '$1 images')));
  if (p.videos) stats.push(stat('videos', count(p.videos, 'preview_video_one', 'preview_videos', '1 video', '$1 videos')));
  statsEl.replaceChildren(...stats);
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
