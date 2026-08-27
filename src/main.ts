import './style.css';

import { getGgwaveModule } from './ggwave/ggwaveClient';
import { buildProtocolOptions, type ProtocolOption } from './ggwave/protocols';
import * as appState from './state/appState';
import { renderChatTimeline } from './ui/renderChatTimeline';
import { renderStatusBanner } from './ui/renderStatusBanner';
import { renderProtocolOptions } from './ui/renderProtocolOptions';
import { lockViewportHeight } from './ui/lockViewportHeight';
import { onAudioContextStateChange, currentAudioContextState, ensureRunning } from './audio/audioContextSingleton';
import { sendText, sendFile, estimateFileTransferSeconds, isTxBusy } from './audio/txPipeline';
import { startListening, stopListening, isListening } from './audio/rxPipeline';
import { sha256HexOfText } from './utils/hash';
import { getIdentity, getSenderId, setUsername } from './identity/identity';
import { maxTextBytesFor, generateTransferId } from './protocol/envelope';
import { TransferManager } from './protocol/fileTransfer';

lockViewportHeight();

// --- DOM references ---
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const usernameChip = $<HTMLButtonElement>('username-chip');
const protocolTrigger = $<HTMLButtonElement>('protocol-trigger');
const protocolModalOverlay = $<HTMLDivElement>('protocol-modal-overlay');
const protocolModalCloseBtn = $<HTMLButtonElement>('protocol-modal-close');
const protocolOptionsEl = $<HTMLDivElement>('protocol-options');
const listenToggleBtn = $<HTMLButtonElement>('listen-toggle');
const clearChatBtn = $<HTMLButtonElement>('clear-chat-btn');
const statusBannerEl = $<HTMLDivElement>('status-banner');
const chatTimelineEl = $<HTMLElement>('chat-timeline');
const textForm = $<HTMLFormElement>('text-form');
const textInput = $<HTMLInputElement>('text-input');
const fileInput = $<HTMLInputElement>('file-input');
const filePreviewEl = $<HTMLDivElement>('file-preview');
const filePreviewNameEl = $<HTMLSpanElement>('file-preview-name');
const filePreviewEtaEl = $<HTMLSpanElement>('file-preview-eta');
const filePreviewCancelBtn = $<HTMLButtonElement>('file-preview-cancel');
const filePreviewSendBtn = $<HTMLButtonElement>('file-preview-send');

let protocolOptions: ProtocolOption[] = [];
let selectedProtocolId: number | null = null;
let selectedFile: File | null = null;
/** One AbortController per outgoing transfer in progress, so it can be cancelled from its button. */
const activeSendControllers = new Map<string, AbortController>();

function currentProtocolId(): number {
  return selectedProtocolId ?? NaN; // encodeText() already throws a clear error if this arrives as NaN (ggwave hasn't loaded yet)
}

// --- render ---
function render(): void {
  const state = appState.getState();
  renderStatusBanner(statusBannerEl, state);
  renderChatTimeline(chatTimelineEl, state);
  // "Listening" state is now shown only via the 🎧 button's green border
  // (see .icon-btn[aria-pressed='true'] in style.css) — no separate text.
  listenToggleBtn.setAttribute('aria-pressed', String(state.listening));
}

appState.subscribe(render);

// --- identity (name#hash) ---
function refreshIdentityUi(): void {
  const senderId = getSenderId();
  usernameChip.textContent = `👤 ${senderId} ✎`;
  // Character (UTF-16) approximation, not exact UTF-8 bytes — good enough as
  // a UI guide; the real budget check lives in txPipeline.playPayload().
  textInput.maxLength = maxTextBytesFor(senderId);
}

usernameChip.addEventListener('click', () => {
  const next = prompt('Choose your username (your identification hash stays the same):', getIdentity().name);
  if (next === null) return; // cancelled
  setUsername(next);
  refreshIdentityUi();
});

refreshIdentityUi();

// delegation for the hashes' "copy" buttons (they live inside re-rendered bubbles)
document.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement;
  if (!target.matches('.copy-btn')) return;
  const value = target.getAttribute('data-copy');
  if (!value) return;
  navigator.clipboard.writeText(value).then(
    () => {
      const original = target.textContent;
      target.textContent = 'copied ✓';
      setTimeout(() => (target.textContent = original), 1200);
    },
    () => {
      /* clipboard unavailable: do nothing, the hash is still visible to copy by hand */
    },
  );
});

// delegation for the "Cancel" button of an outgoing file transfer in progress
document.addEventListener('click', (ev) => {
  const target = ev.target as HTMLElement;
  if (!target.matches('.cancel-send-btn')) return;
  const transferId = target.getAttribute('data-cancel-transfer-id');
  if (!transferId) return;
  activeSendControllers.get(transferId)?.abort();
});

// --- audio context state ---
appState.setAudioContextState(currentAudioContextState());
onAudioContextStateChange((s) => appState.setAudioContextState(s));

// --- clear chat ---
clearChatBtn.addEventListener('click', () => {
  if (confirm("Delete this chat's entire history? This can't be undone (it only lives in memory).")) {
    appState.clearHistory();
  }
});

// --- incoming transfers ---
const transferManager = new TransferManager(
  (progress) => {
    appState.upsertIncomingFile({
      id: progress.transferId,
      fileName: progress.fileName,
      fileSize: progress.fileSize,
      totalChunks: progress.totalChunks,
      receivedChunks: progress.receivedChunks,
    });
  },
  (completed) => {
    appState.upsertIncomingFile({
      id: completed.transferId,
      fileName: completed.fileName,
      completed: true,
      url: completed.url,
      receivedHash: completed.receivedHash,
    });
  },
);

document.addEventListener('click', (ev) => {
  if ((ev.target as HTMLElement).id !== 'retry-mic-btn') return;
  listenToggleBtn.click();
});

// --- protocol picker: modal, not a combo in the main view ---
function updateProtocolTriggerLabel(): void {
  const opt = protocolOptions.find((o) => o.id === selectedProtocolId);
  protocolTrigger.textContent = `🔊 ${opt?.label ?? 'Protocol'}`;
}

function openProtocolModal(): void {
  protocolModalOverlay.classList.remove('modal-overlay--hidden');
}

function closeProtocolModal(): void {
  protocolModalOverlay.classList.add('modal-overlay--hidden');
}

protocolTrigger.addEventListener('click', openProtocolModal);
protocolModalCloseBtn.addEventListener('click', closeProtocolModal);
// close by tapping the dark backdrop, outside the modal card
protocolModalOverlay.addEventListener('click', (ev) => {
  if (ev.target === protocolModalOverlay) closeProtocolModal();
});
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') closeProtocolModal();
});

protocolOptionsEl.addEventListener('click', (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>('.protocol-option');
  if (!btn) return;
  const id = Number(btn.dataset.protocolId);
  if (!Number.isFinite(id)) return;
  selectedProtocolId = id;
  updateProtocolTriggerLabel();
  renderProtocolOptions(protocolOptionsEl, protocolOptions, selectedProtocolId);
  closeProtocolModal();
  void refreshFileEta(); // no-op if there's no file in the preview tray
});

// --- bootstrap: load ggwave and populate the protocol options ---
getGgwaveModule().then((ggwave) => {
  protocolOptions = buildProtocolOptions(ggwave);
  selectedProtocolId = protocolOptions[0]?.id ?? null;
  updateProtocolTriggerLabel();
  renderProtocolOptions(protocolOptionsEl, protocolOptions, selectedProtocolId);
});

// --- listening ---
async function beginListening(): Promise<void> {
  try {
    await startListening({
      onText: (senderId, text) => appState.addIncomingTextMessage(senderId, text),
      onFileHeader: (h) => {
        transferManager.ingestHeader({
          transferId: h.transferId,
          totalChunks: h.totalChunks,
          fileName: h.fileName,
          fileSize: h.fileSize,
          mimeType: h.mimeType,
          senderId: h.senderId,
        });
        appState.upsertIncomingFile({ id: h.transferId, senderId: h.senderId });
        // Hash of the name (with extension) exactly as it arrived in the header —
        // available as soon as it arrives, without waiting for the content
        // chunks to complete.
        sha256HexOfText(h.fileName).then((nameHash) => {
          appState.upsertIncomingFile({ id: h.transferId, nameHash });
        });
      },
      onFileChunk: (c) =>
        transferManager.ingestChunk({ transferId: c.transferId, index: c.index, data: c.data }),
      // Valid ggwave sound that doesn't speak our protocol (another app/device
      // emitting plain ggwave) — still shown, attributed to "Unknown",
      // instead of being silently dropped.
      onRaw: (text) => appState.addIncomingTextMessage('Unknown', text),
      onError: (err) => appState.setLastDecodeError(String((err as Error)?.message ?? err)),
    });
    appState.setMicPermission('granted');
    appState.setListening(true);
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
      appState.setMicPermission('denied');
    } else {
      appState.setLastDecodeError(String((err as Error)?.message ?? err));
    }
  }
}

listenToggleBtn.addEventListener('click', async () => {
  if (isListening()) {
    stopListening();
    appState.setListening(false);
    return;
  }
  await beginListening();
});

// Requests mic permission as soon as the page loads, and if granted, starts
// listening on its own (getUserMedia doesn't require a user gesture, unlike
// AudioContext.resume() — see the comment in rxPipeline.startListening()).
void beginListening();

// Autoplay policy: the AudioContext starts "suspended" until the first user
// gesture. With this, ANY tap on the page (doesn't need to be specifically
// "Listen" or "Send") activates it, so the auto-start above begins
// processing audio as soon as the user interacts with anything.
document.addEventListener('pointerdown', () => void ensureRunning(), { once: true });

// --- send text ---
textForm.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const text = textInput.value.trim();
  if (!text || isTxBusy()) return;

  textInput.value = '';
  // Optimistic bubble: appears as soon as "send" is tapped, like any chat.
  // Has nothing to do with the echo gate (that's about what's LISTENED to);
  // this is directly what the client itself just sent.
  const id = appState.addOutgoingTextMessage(getSenderId(), text);

  try {
    await sendText(text, currentProtocolId());
    appState.setOutgoingTextStatus(id, 'sent');
  } catch (err) {
    appState.setOutgoingTextStatus(id, 'error');
    appState.setLastDecodeError(String((err as Error)?.message ?? err));
  }
});

// --- attach file ---
function hideFilePreview(): void {
  filePreviewEl.classList.add('file-preview--hidden');
  filePreviewNameEl.textContent = '';
  filePreviewEtaEl.textContent = '';
  filePreviewSendBtn.disabled = true;
  selectedFile = null;
  fileInput.value = '';
}

/**
 * Recalculates and shows the ETA for `selectedFile` with the CURRENTLY
 * chosen protocol. Kept separate from fileInput's 'change' event because the
 * ETA also needs to refresh when the user switches protocol while a file is
 * already in the preview tray — before, it was only computed once when the
 * file was picked, so switching protocols afterwards didn't update the
 * displayed number (it looked like the protocol had no effect on the time).
 */
async function refreshFileEta(): Promise<void> {
  if (!selectedFile) return;
  const file = selectedFile;
  filePreviewEtaEl.textContent = 'Estimating time…';
  filePreviewSendBtn.disabled = true;
  try {
    const seconds = await estimateFileTransferSeconds(file, currentProtocolId());
    // The user may have cancelled the preview (or picked a DIFFERENT file)
    // while this async estimate was in flight — don't overwrite the state if
    // it no longer corresponds to this file.
    if (selectedFile !== file) return;
    filePreviewEtaEl.textContent = `~${Math.ceil(seconds)}s over sound`;
  } catch (err) {
    if (selectedFile !== file) return;
    filePreviewEtaEl.textContent = `Couldn't estimate: ${(err as Error)?.message ?? err}`;
  }
  filePreviewSendBtn.disabled = false;
}

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0] ?? null;
  if (!file) return;

  // No size limit: any file can be picked. The real ETA (estimated below
  // from the actual duration of the first chunk) is what tells the user
  // whether it's worth it, instead of an arbitrary cap that blocks them.
  selectedFile = file;
  filePreviewEl.classList.remove('file-preview--hidden');
  filePreviewNameEl.textContent = file.name;
  await refreshFileEta();
});

filePreviewCancelBtn.addEventListener('click', () => hideFilePreview());

filePreviewSendBtn.addEventListener('click', async () => {
  if (!selectedFile || isTxBusy()) return;
  const file = selectedFile;
  hideFilePreview(); // the file now lives as a bubble in the timeline, not in the preview bar

  // Generated HERE (not inside sendFile) so the card's cancel button has a
  // transferId to point to from the very first render, before the first
  // sound starts playing.
  const transferId = generateTransferId();
  const controller = new AbortController();
  activeSendControllers.set(transferId, controller);

  try {
    await sendFile(
      file,
      currentProtocolId(),
      transferId,
      (progress) => {
        appState.upsertOutgoingFile({
          id: progress.transferId,
          senderId: progress.senderId,
          fileName: progress.fileName,
          fileSize: progress.fileSize,
          localHash: progress.localHash,
          nameHash: progress.nameHash,
          sentChunks: progress.sent,
          totalChunks: progress.total,
          status: progress.status,
        });
      },
      controller.signal,
    );
  } catch (err) {
    appState.setLastDecodeError(`Error sending file: ${(err as Error)?.message ?? err}`);
  } finally {
    activeSendControllers.delete(transferId);
  }
});

render();
