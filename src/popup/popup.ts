// Popup entry point. Wires the three feature modules together; the actual
// behavior lives in:
//   - i18n.ts          — localize the DOM
//   - settings-form.ts — the settings view (restore + persist + previews)
//   - actions.ts       — the export flows
//   - page-card.ts     — the post detected on the current page
import { applyI18n } from './i18n';
import { initSettingsForm } from './settings-form';
import { initActions } from './actions';
import { initBatchUi } from './batch-ui';
import { initExportModeTabs } from './export-mode';
import { initBatchEngineUi } from './batch-engine-ui';
import { initPageCard } from './page-card';

// ─── Footer version ───────────────────────────────────────────────────

const footerVersion = document.getElementById('footer-version');
if (footerVersion) {
  footerVersion.textContent = `v${chrome.runtime.getManifest().version}`;
}

// ─── Initialize i18n ──────────────────────────────────────────────────

applyI18n();

// ─── View switching: main ↔ settings ──────────────────────────────────

const viewMain = document.getElementById('view-main');
const viewSettings = document.getElementById('view-settings');
const btnSettings = document.getElementById('btn-settings');
const btnBack = document.getElementById('btn-back');

btnSettings?.addEventListener('click', () => {
  viewMain?.classList.add('hidden');
  viewSettings?.classList.remove('hidden');
  btnSettings?.classList.add('hidden');
});
btnBack?.addEventListener('click', () => {
  viewSettings?.classList.add('hidden');
  viewMain?.classList.remove('hidden');
  btnSettings?.classList.remove('hidden');
});

// ─── Initial focus ────────────────────────────────────────────────────

// Safari focuses the first focusable element when the popover opens, which
// draws a focus ring on a control the user never chose. Drop any focus that
// arrives before the first key press or click; after that, focus is theirs.
function dropInitialFocus(): void {
  const blur = (el: Element | null) => {
    if (el instanceof HTMLElement && el !== document.body) el.blur();
  };
  const onFocusIn = (e: FocusEvent) => blur(e.target as Element | null);
  const stop = () => document.removeEventListener('focusin', onFocusIn);
  blur(document.activeElement);
  document.addEventListener('focusin', onFocusIn);
  window.addEventListener('keydown', stop, { once: true, capture: true });
  window.addEventListener('pointerdown', stop, { once: true, capture: true });
}

dropInitialFocus();

// ─── Feature modules ──────────────────────────────────────────────────

initBatchEngineUi();
initExportModeTabs();
initSettingsForm();
initActions();
void initBatchUi();
void initPageCard();
