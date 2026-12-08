// The export flows (Download / Copy / PDF / Notion / Obsidian), the Save to
// selection that picks between them, plus the shared extraction call and the status/loading UI they drive. Reads the user's
// current selections from the DOM refs and the settings-form field maps; it
// does not own any settings state.

import type {
  ExtractResponse,
  DownloadRequest,
  DownloadResponse,
  ExtractedContent,
  ResolveVideoUrlsResponse,
  SingleExportClaimMessage,
  SingleExportDownloadMessage,
  SingleExportDownloadedMessage,
  SingleExportRequest,
  SingleExportResultMessage,
  SingleExportState,
  SingleExportTarget,
} from '../types/messages';
import { SINGLE_EXPORT_PORT } from '../types/messages';
import { postProcess, markdownOptions, buildFilename, type PostProcessResult } from '../shared/post-process';
import { buildFormatExport, type ExportFormat } from '../shared/export-formats';
import { buildObsidianUrl } from '../shared/obsidian';
import { hostMatches } from '../shared/media';
import { renderMarkdown } from '../ast/render-markdown';
import { resolveLocalVideo, type VideoAttachment } from '../shared/local-video';
import { currentFrontmatterFields, readSingleFormat, applySingleFormat, persistAll, readSettingsForm, saveLocalMediaEnabled, syncOptionsSummary } from './settings-form';
import type { BatchFormat } from '../shared/settings';
import {
  btnDownload,
  btnCopy,
  chkZip,
  btnNotion,
  btnObsidian,
  dest,
  fmtButtons,
  btnFmtPdf,
  btnDownloadLabel,
  statusEl,
  chkMetadata,
  chkInlineStats,
  chkObsidianFriendly,
  txtFilenameTemplate,
  txtObsidianTags,
  txtObsidianVault,
  txtObsidianFolder,
} from './dom';

// Every button the export flows disable while one of them is running, so a
// second click can't race an in-flight extraction (the format selectors too,
// so the target format can't change mid-flight).
const allExportButtons = [btnDownload, btnCopy, btnNotion, btnObsidian, btnFmtPdf, ...fmtButtons];

function showStatus(
  message: string,
  type: 'success' | 'error' | 'info'
): void {
  statusEl.textContent = message;
  statusEl.className = `status ${type}`;

  // Auto-hide success messages after 3 seconds
  if (type === 'success') {
    setTimeout(() => {
      statusEl.className = 'status hidden';
    }, 3000);
  }
}

// Where the primary button sends the post. 'file' downloads the selected
// format; the other three are not file formats the Download/Copy pipeline
// knows (PDF prints, Notion and Obsidian go through the clipboard), so each is
// a target beside the selected format, remembered across popup opens.
type Target = 'file' | 'pdf' | 'notion' | 'obsidian';
const TARGET_KEY = 'singleTarget';
// Before Notion and Obsidian became targets, PDF alone was stored as a flag.
const PDF_MODE_KEY = 'singleFormatPdf';
let target: Target = 'file';

const targetButtons: [Exclude<Target, 'file'>, HTMLButtonElement][] = [
  ['pdf', btnFmtPdf],
  ['notion', btnNotion],
  ['obsidian', btnObsidian],
];

const t = (key: string, fallback: string): string => chrome.i18n.getMessage(key) || fallback;

// What the primary button does with the current selection.
function primaryLabel(): string {
  if (target === 'pdf') return t('primary_pdf', 'Export PDF');
  if (target === 'notion') return t('primary_notion', 'Save to Notion');
  if (target === 'obsidian') return t('primary_obsidian', 'Add to Obsidian');
  const fmt = readSingleFormat();
  if (fmt === 'md') return t('primary_markdown', 'Download Markdown');
  return chrome.i18n.getMessage('primary_format', [fmt.toUpperCase()]) || `Download ${fmt.toUpperCase()}`;
}

// Reflect the selection in the radio group and the controls that depend on it.
function syncFormatUi(): void {
  const fmt = readSingleFormat();
  for (const b of fmtButtons) b.setAttribute('aria-checked', String(target === 'file' && b.dataset.format === fmt));
  for (const [name, btn] of targetButtons) btn.setAttribute('aria-checked', String(target === name));
  dest.dataset.target = target;
  btnDownloadLabel.textContent = primaryLabel();
  // A PDF is printed, not text: there is nothing to put on the clipboard.
  btnCopy.disabled = target === 'pdf';
  // Media is saved next to a downloaded Markdown file and nowhere else; the
  // options row and its summary read this to show that.
  dest.closest<HTMLElement>('.popup-container')!.dataset.localMedia = String(target === 'file' && fmt === 'md');
  syncOptionsSummary();
}

function setTarget(next: Target): void {
  target = next;
  chrome.storage.local.set({ [TARGET_KEY]: next });
  syncFormatUi();
}

type LoadingTarget = 'download' | 'copy' | 'obsidian' | 'pdf' | 'notion';

function setLoading(loading: boolean, busyTarget?: LoadingTarget): void {
  for (const btn of allExportButtons) btn.disabled = loading;

  // Only the button that was clicked shows the work. Everything but Copy runs
  // from the primary button.
  const buttons: [LoadingTarget[], HTMLButtonElement, string, string][] = [
    [['download', 'pdf', 'notion', 'obsidian'], btnDownload, primaryLabel(), busyTarget === 'pdf' ? t('rendering_pdf', 'Rendering PDF…') : t('extracting', 'Extracting…')],
    // Copy is an icon: its pulse shows the work, there is no label to change.
    [['copy'], btnCopy, '', ''],
  ];
  for (const [targets, btn, idle, busy] of buttons) {
    const active = loading && (!busyTarget || targets.includes(busyTarget));
    btn.classList.toggle('loading', active);
    const label = btn.querySelector('.btn-label');
    if (label) label.textContent = active ? busy : idle;
  }
  if (!loading) syncFormatUi();
}

// The popup's port to the tab's content script (issue #191). The browser closes it
// when the popup closes. Then the content script does the last step of an
// export that the popup did not claim. null when the tab has no content script.
let tabPort: chrome.runtime.Port | null = null;
let tabPortReady: Promise<void> = Promise.resolve();
let onExtractResult: ((response: ExtractResponse | 'busy' | undefined) => void) | null = null;
let onDownloadResult: ((error: string | null) => void) | null = null;

async function connectToTab(): Promise<void> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  // Not only on /status/ pages: the user can move to another x.com page while
  // an export runs, and the content script stays in that tab.
  if (!tab?.id || !hostMatches(tab.url || '', 'x.com', 'www.x.com')) return;

  const port = chrome.tabs.connect(tab.id, { name: SINGLE_EXPORT_PORT });
  port.onMessage.addListener((msg: SingleExportResultMessage | SingleExportDownloadedMessage | SingleExportState) => {
    if (msg.action === 'SINGLE_EXPORT_RESULT') {
      onExtractResult?.(msg.response);
      onExtractResult = null;
    } else if (msg.action === 'SINGLE_EXPORT_DOWNLOADED') {
      onDownloadResult?.(msg.error);
      onDownloadResult = null;
    } else if (msg.busy) {
      // An export from a closed popup still runs in this tab. A click that
      // came before this message gets no export of its own.
      onExtractResult?.('busy');
      onExtractResult = null;
      setLoading(false);
      setLoading(true, msg.busy);
    } else {
      setLoading(false);
    }
  });
  port.onDisconnect.addListener(() => {
    // No content script answers, for example an old one after an extension
    // reload. Reading lastError stops the browser from logging it.
    void chrome.runtime.lastError;
    tabPort = null;
    onExtractResult?.(undefined);
    onExtractResult = null;
    onDownloadResult?.(chrome.i18n.getMessage('download_failed') || 'Download failed.');
    onDownloadResult = null;
  });
  tabPort = port;
}

// Tell the content script that the popup does the last step now, so the
// content script does not do it too when the popup closes. Send it after
// every slow step and immediately before the clipboard write.
function claimExport(): void {
  const msg: SingleExportClaimMessage = { action: 'SINGLE_EXPORT_CLAIM' };
  tabPort?.postMessage(msg);
}

// Download through the content script, which also claims the export. The
// background can take long to answer (zip mode fetches the media first), and
// if the popup closes before then, the content script shows the answer in a
// toast. Resolves to the error to show, or null when the download started.
async function downloadThroughTab(request: DownloadRequest): Promise<string | null> {
  const port = tabPort;
  if (!port) {
    const response: DownloadResponse | undefined = await chrome.runtime.sendMessage(request);
    return response?.success ? null : response?.error || chrome.i18n.getMessage('download_failed') || 'Download failed.';
  }
  return new Promise((resolve) => {
    onDownloadResult = resolve;
    const msg: SingleExportDownloadMessage = { action: 'SINGLE_EXPORT_DOWNLOAD', request };
    port.postMessage(msg);
  });
}

// Shared up-front guard + extraction: resolve the active tab, confirm it's a
// specific X.com status page, and ask the content script for the post. Both
// the Markdown flows and the alternate-format exports build on the
// ExtractedContent it returns.
async function extractContent(target: SingleExportTarget, format: BatchFormat): Promise<ExtractedContent> {
  const [tab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });

  if (!tab?.id) {
    throw new Error('Unable to access the current tab.');
  }

  const url = tab.url || '';
  if (!hostMatches(url, 'x.com', 'www.x.com')) {
    throw new Error(chrome.i18n.getMessage('footer_hint') || 'Navigate to a tweet or article on X.com first.');
  }

  if (!url.includes('/status/')) {
    throw new Error(
      chrome.i18n.getMessage('error_specific_page') || 'Open a specific tweet or article page (with /status/ in the URL).'
    );
  }

  await tabPortReady;
  const port = tabPort;
  const response = port
    ? await new Promise<ExtractResponse | 'busy' | undefined>((resolve) => {
        onExtractResult = resolve;
        const request: SingleExportRequest = { action: 'SINGLE_EXPORT', target, format, settings: readSettingsForm() };
        port.postMessage(request);
      })
    : undefined;

  // After an extension reload the content script already in the tab is
  // orphaned and can't answer, so the port closes without a result. Surface
  // the "reload the page" hint.
  if (response === 'busy') throw new ExportBusyError();
  if (!response) {
    throw new Error(chrome.i18n.getMessage('error_reload') || 'Reload the page and try again.');
  }
  if (!response.success || !response.data) {
    throw new Error(response.error || chrome.i18n.getMessage('error_failed') || 'Failed to extract content.');
  }

  return response.data;
}

async function extractMarkdown(
  forAction: 'download' | 'copy' | 'obsidian' = 'download',
): Promise<PostProcessResult> {
  const opts = markdownOptions(readSettingsForm(), forAction);

  const data = await extractContent(forAction, 'md');

  return postProcess(data, {
    ...opts,
    videoAttachments: opts.downloadImages ? await localVideoAttachments(data) : undefined,
  });
}

// Turn this post's videos into local files, when the user asked for Media.
//
// The Markdown is re-rendered from the filled-in AST so its [▶ Video] link
// points at the file we're about to save. Re-rendering is safe because the
// content script renders with no options — includeVideoLinks is the only
// difference between the two passes.
//
// A post that HAS video and still didn't resolve says so, because silently
// shipping the thumbnail is the one outcome the user can't tell apart from
// success until they open the folder.
async function localVideoAttachments(data: ExtractedContent): Promise<VideoAttachment[] | undefined> {
  if (!saveLocalMediaEnabled() || !data.body) return undefined;

  const result = await resolveLocalVideo(data.body, data.tweetId, async (tweetId) => {
    const response: ResolveVideoUrlsResponse | undefined = await chrome.runtime.sendMessage({
      action: 'RESOLVE_VIDEO_URLS',
      tweetId,
    });
    return response?.urls ?? [];
  });
  if (result.status === 'none') return undefined;
  if (result.status === 'unresolved') {
    showStatus(
      chrome.i18n.getMessage('video_unresolved') ||
        'Video kept as a link — reload the post once, then export again.',
      'info'
    );
    return undefined;
  }

  data.markdown = renderMarkdown(data.body, { includeVideoLinks: true });
  return result.attachments;
}

// Another export still runs in this tab, and the popup already shows it as
// busy (SINGLE_EXPORT_STATE). Not an error to show.
class ExportBusyError extends Error {}

function handleExtractionError(err: unknown): void {
  if (err instanceof ExportBusyError) return;
  // The popup shows the error, so the content script must not try the export
  // again when the popup closes.
  claimExport();
  const message =
    err instanceof Error ? err.message : (chrome.i18n.getMessage('error_unexpected') || 'An unexpected error occurred.');

  if (message.includes('Receiving end does not exist')) {
    showStatus(chrome.i18n.getMessage('error_reload') || 'Reload the page and try again.', 'error');
  } else {
    showStatus(message, 'error');
  }
  setLoading(false);
}

// Wires the export buttons. Call once on popup open.
export function initActions(): void {
  tabPortReady = connectToTab();

  // ─── Download / Copy: dispatch on the selected format ───
  // '.md' runs the full Markdown pipeline (frontmatter, local images, filename
  // template); the other four go through buildFormatExport.
  btnDownload.addEventListener('click', () => {
    if (target === 'pdf') return void runPdfExport();
    if (target === 'notion') return void runNotionCopy();
    if (target === 'obsidian') return void runObsidianExport();
    const fmt = readSingleFormat();
    if (fmt === 'md') void runMarkdownDownload();
    else void runFormatExport(fmt, 'download');
  });
  btnCopy.addEventListener('click', () => {
    const fmt = readSingleFormat();
    if (fmt === 'md') void runMarkdownCopy();
    else void runFormatExport(fmt, 'copy');
  });

  // ─── Save to: activate + persist the clicked format or target ───
  for (const btn of fmtButtons) {
    btn.addEventListener('click', () => {
      applySingleFormat(btn.dataset.format as BatchFormat);
      persistAll();
      setTarget('file');
    });
  }
  for (const [name, btn] of targetButtons) btn.addEventListener('click', () => setTarget(name));
  // The saved format arrives with the settings, after this module is wired.
  window.addEventListener('plume-format-changed', syncFormatUi);
  chrome.storage.local.get([TARGET_KEY, PDF_MODE_KEY], (res) => {
    const saved = res?.[TARGET_KEY];
    if (saved === 'pdf' || saved === 'notion' || saved === 'obsidian') target = saved;
    else if (saved !== 'file' && res?.[PDF_MODE_KEY] === true) target = 'pdf';
    syncFormatUi();
  });

  // Arrow keys move through the radio group, as in a native one.
  const radios = Array.from(dest.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
  dest.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const i = radios.indexOf(document.activeElement as HTMLButtonElement);
    if (!step || i < 0) return;
    e.preventDefault();
    const next = radios[(i + step + radios.length) % radios.length];
    next.focus();
    next.click();
  });

  // ⌘↩ runs the primary action of the visible mode.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.metaKey) return;
    const primary = [btnDownload, document.getElementById('btn-batch') as HTMLButtonElement | null].find(
      (b) => b && !b.disabled && b.offsetParent !== null
    );
    if (!primary) return;
    e.preventDefault();
    primary.click();
  });
}

// ─── Notion: the post as Markdown on the clipboard, ready to paste ───
// Notion turns pasted Markdown into blocks, but shows a YAML metadata block
// as plain text, so this copy leaves it out.
async function runNotionCopy(): Promise<void> {
  setLoading(true, 'notion');
  statusEl.className = 'status hidden';
  try {
    const data = await extractContent('copy', 'md');
    const result = postProcess(data, { ...markdownOptions(readSettingsForm(), 'copy'), includeMetadata: false });
    claimExport();
    await navigator.clipboard.writeText(result.markdown);
    showStatus(`✓ ${t('notion_copied', 'Copied. Paste it into a Notion page.')}`, 'success');
    setLoading(false);
  } catch (err) {
    handleExtractionError(err);
  }
}

// ─── Add to Obsidian Flow ───
async function runObsidianExport(): Promise<void> {
  setLoading(true, 'obsidian');
  statusEl.className = 'status hidden';

  try {
    const result = await extractMarkdown('obsidian');
    claimExport();
    const vault = txtObsidianVault.value.trim();
    const folder = txtObsidianFolder.value.trim();
    const url = buildObsidianUrl(result.filename, vault, folder);
    // Obsidian reads the note from the clipboard. If the copy failed,
    // opening it would make a note out of whatever the clipboard held before.
    try {
      await navigator.clipboard.writeText(result.markdown);
    } catch {
      throw new Error(chrome.i18n.getMessage('obsidian_copy_failed') || 'Couldn’t copy the note to the clipboard, so Obsidian wasn’t opened. Try again.');
    }

    // Navigate the popup itself to the obsidian:// URL. The OS handler picks
    // it up; the popup closes either way, so we don't leave a blank tab.
    window.location.href = url;

    showStatus(`✓ ${chrome.i18n.getMessage('obsidian_opened') || 'Note copied to clipboard. Opening Obsidian…'}`, 'success');
    setLoading(false);
  } catch (err) {
    handleExtractionError(err);
  }
}

// ─── PDF: the content script renders the post and opens the print page ───
async function runPdfExport(): Promise<void> {
  setLoading(true, 'pdf');
  statusEl.className = 'status hidden';
  try {
    const [tab] = await new Promise<chrome.tabs.Tab[]>((resolve) =>
      chrome.tabs.query({ active: true, currentWindow: true }, resolve)
    );
    if (!tab?.id) {
      showStatus(chrome.i18n.getMessage('error_no_tab') || 'No active tab.', 'error');
      setLoading(false);
      return;
    }
    // Same up-front host check as the markdown/copy/obsidian flow — without
    // it, sendMessage falls through to "Receiving end does not exist" and the
    // user gets the misleading "Reload the page and try again" hint.
    const url = tab.url || '';
    if (!hostMatches(url, 'x.com', 'www.x.com')) {
      showStatus(
        chrome.i18n.getMessage('footer_hint') || 'Navigate to a tweet or article on X.com first.',
        'error',
      );
      setLoading(false);
      return;
    }
    if (!url.includes('/status/')) {
      showStatus(
        chrome.i18n.getMessage('error_specific_page') ||
          'Open a specific tweet or article page (with /status/ in the URL).',
        'error',
      );
      setLoading(false);
      return;
    }
    chrome.tabs.sendMessage(tab.id, { action: 'EXPORT_PDF' }, (resp) => {
      if (chrome.runtime.lastError) {
        const msg = chrome.runtime.lastError.message || '';
        // Same friendly hint as the markdown flow: content script isn't on
        // this page (non-/status/ URL or just-reloaded extension).
        if (msg.includes('Receiving end does not exist')) {
          showStatus(chrome.i18n.getMessage('error_reload') || 'Reload the page and try again.', 'error');
        } else {
          showStatus(msg || 'PDF export failed.', 'error');
        }
      } else if (!resp?.success) {
        showStatus(resp?.error || chrome.i18n.getMessage('pdf_failed') || 'PDF export failed.', 'error');
      } else {
        showStatus(`✓ ${chrome.i18n.getMessage('pdf_downloaded') || 'PDF downloaded!'}`, 'success');
      }
      setLoading(false);
    });
  } catch (err) {
    handleExtractionError(err);
  }
}

// ─── Markdown Download (.md) ───
async function runMarkdownDownload(): Promise<void> {
  setLoading(true, 'download');
  statusEl.className = 'status hidden';

  try {
    const result = await extractMarkdown();

    // Zip only earns its keep when there is media to keep together with the
    // Markdown — a lone .md in an archive is just an extra step for the user.
    const downloadMsg: DownloadRequest = {
      action: 'DOWNLOAD_MD',
      content: result.markdown,
      filename: result.filename,
      images: result.images.length > 0 ? result.images : undefined,
      zip: chkZip.checked && result.images.length > 0,
    };

    const error = await downloadThroughTab(downloadMsg);
    if (error) {
      showStatus(error, 'error');
    } else {
      const typeLabels: Record<string, string> = {
        article: chrome.i18n.getMessage('article_downloaded') || 'Article downloaded!',
        thread: chrome.i18n.getMessage('thread_downloaded') || 'Thread downloaded!',
        tweet: chrome.i18n.getMessage('tweet_downloaded') || 'Tweet downloaded!',
      };
      const label = typeLabels[result.type] || chrome.i18n.getMessage('downloaded') || 'Downloaded!';
      showStatus(`✓ ${label}`, 'success');
    }
    setLoading(false);
  } catch (err) {
    handleExtractionError(err);
  }
}

// ─── Markdown Copy (.md) ───
async function runMarkdownCopy(): Promise<void> {
  setLoading(true, 'copy');
  statusEl.className = 'status hidden';

  try {
    const result = await extractMarkdown('copy');
    claimExport();

    await navigator.clipboard.writeText(result.markdown);

    const typeLabels: Record<string, string> = {
      article: chrome.i18n.getMessage('article_copied') || 'Article copied!',
      thread: chrome.i18n.getMessage('thread_copied') || 'Thread copied!',
      tweet: chrome.i18n.getMessage('tweet_copied') || 'Tweet copied!',
    };
    const label = typeLabels[result.type] || chrome.i18n.getMessage('copied') || 'Copied!';
    showStatus(`✓ ${label}`, 'success');
    setLoading(false);
  } catch (err) {
    handleExtractionError(err);
  }
}

// Build one of the alternate formats (HTML / JSON / TXT / CSV) from the current
// page and either download it or copy it to the clipboard. Metadata is always
// requested so CSV/JSON/HTML have engagement counts available regardless of the
// popup toggles.
async function runFormatExport(format: ExportFormat, action: 'download' | 'copy'): Promise<void> {
  setLoading(true, action);
  statusEl.className = 'status hidden';

  try {
    const data = await extractContent(action, format);
    const obsidianFriendly = chkObsidianFriendly.checked;
    const exported = buildFormatExport(format, data, {
      includeEngagement: chkInlineStats.checked,
      obsidianFriendly,
      frontmatterFields: currentFrontmatterFields(obsidianFriendly),
      obsidianTagsTemplate: txtObsidianTags.value.trim(),
      includeMetadata: chkMetadata.checked,
    });

    if (action === 'copy') {
      claimExport();
      await navigator.clipboard.writeText(exported.content);
      showStatus(`✓ .${exported.ext} ${chrome.i18n.getMessage('copied') || 'Copied!'}`, 'success');
      setLoading(false);
      return;
    }

    const filename = buildFilename(data, txtFilenameTemplate.value.trim()).replace(/\.md$/i, `.${exported.ext}`);

    const downloadMsg: DownloadRequest = {
      action: 'DOWNLOAD_MD',
      content: exported.content,
      filename,
      mime: exported.mime,
    };

    const error = await downloadThroughTab(downloadMsg);
    if (error) {
      showStatus(error, 'error');
    } else {
      showStatus(`✓ .${exported.ext} ${chrome.i18n.getMessage('downloaded') || 'Downloaded!'}`, 'success');
    }
    setLoading(false);
  } catch (err) {
    handleExtractionError(err);
  }
}
