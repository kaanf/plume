// Tier-1 export mode: Single ↔ Batch. The selection is remembered across
// popup opens, and batch-ui forces Batch when it finds a job already running
// so reopening the popup mid-job lands on the progress, not on Single.

import { syncBatchControls } from './settings-form';
import { syncBatchEngineVisibility } from './batch-engine-ui';

const EXPORT_MODE_KEY = 'lastExportMode';
const OPEN_KEY = 'exportSettingsOpen';

// Batch is entered from the footer link and left with the header's back button.
const toSingle = document.getElementById('tab-mode-single');
const toBatch = document.getElementById('tab-mode-batch');
const container = document.querySelector<HTMLElement>('.popup-container');
const panelSingle = document.getElementById('panel-single');
const panelBatch = document.getElementById('batch-section');
// Format + output controls only apply to batch runs, so they ride with the mode.
const batchFormatControls = document.getElementById('batch-format-controls');
// Export settings is collapsible and starts collapsed: its summary row names
// what is switched on. The user's own fold, per mode, is remembered below.
const exportSettings = document.getElementById('export-settings') as HTMLDetailsElement | null;
const exportOptions = exportSettings?.parentElement;
const openState = { single: false, batch: false };
let currentSingle = true;

export function setExportMode(single: boolean, persist = true): void {
  currentSingle = single;
  // The header, the footer, and the options row lay out per mode from this.
  if (container) container.dataset.mode = single ? 'single' : 'batch';
  panelSingle?.classList.toggle('hidden', !single);
  panelBatch?.classList.toggle('hidden', single);
  batchFormatControls?.classList.toggle('hidden', single);
  if (exportSettings) exportSettings.open = single ? openState.single : openState.batch;
  // Export settings is the last row in Single, but sits above the Batch
  // controls: below them, the taller batch view pushes it past the popup's
  // height.
  if (exportOptions) {
    if (single) exportOptions.parentElement?.append(exportOptions);
    else panelBatch?.before(exportOptions);
  }
  // Engine controls ride with the export mode too (batch-only).
  syncBatchEngineVisibility(single);
  // The format-gated toggle disabling depends on mode, so re-sync after the
  // batch controls' visibility flips.
  syncBatchControls();
  if (persist) chrome.storage.local.set({ [EXPORT_MODE_KEY]: single ? 'single' : 'batch' });
}

export function initExportModeTabs(): void {
  toSingle?.addEventListener('click', () => setExportMode(true));
  toBatch?.addEventListener('click', () => setExportMode(false));
  // Remember the fold the user leaves each mode in, so it survives re-open.
  exportSettings?.addEventListener('toggle', () => {
    openState[currentSingle ? 'single' : 'batch'] = exportSettings.open;
    chrome.storage.local.set({ [OPEN_KEY]: openState });
  });
  chrome.storage.local.get([EXPORT_MODE_KEY, OPEN_KEY], (res) => {
    const saved = res[OPEN_KEY] as Partial<typeof openState> | undefined;
    if (saved) {
      if (typeof saved.single === 'boolean') openState.single = saved.single;
      if (typeof saved.batch === 'boolean') openState.batch = saved.batch;
    }
    if (res[EXPORT_MODE_KEY] === 'batch') setExportMode(false, false);
    else if (exportSettings) exportSettings.open = openState.single;
  });
}
