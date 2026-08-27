import type {
  AppState,
  IncomingFileEntry,
  IncomingTextMessage,
  OutgoingFileEntry,
  OutgoingTextMessage,
} from '../state/appState';
import { colorForSenderId } from '../utils/userColor';

/**
 * Single chat-style timeline: merges incoming/outgoing text and
 * incoming/outgoing files, sorted by timestamp, and renders them as
 * alternating bubbles (outgoing on the right, incoming on the left) — like
 * any web chat. It's a view purely derived from appState, not its own slice
 * of state.
 */
type ChatItem =
  | { kind: 'text'; direction: 'out'; timestamp: number; msg: OutgoingTextMessage }
  | { kind: 'text'; direction: 'in'; timestamp: number; msg: IncomingTextMessage }
  | { kind: 'file'; direction: 'out'; timestamp: number; file: OutgoingFileEntry }
  | { kind: 'file'; direction: 'in'; timestamp: number; file: IncomingFileEntry };

function buildTimeline(state: AppState): ChatItem[] {
  const items: ChatItem[] = [
    ...state.outgoingTextHistory.map((msg): ChatItem => ({ kind: 'text', direction: 'out', timestamp: msg.timestamp, msg })),
    ...state.incomingTextHistory.map((msg): ChatItem => ({ kind: 'text', direction: 'in', timestamp: msg.timestamp, msg })),
    ...state.outgoingFiles.map((file): ChatItem => ({ kind: 'file', direction: 'out', timestamp: file.timestamp, file })),
    ...state.incomingFiles.map((file): ChatItem => ({ kind: 'file', direction: 'in', timestamp: file.timestamp, file })),
  ];
  items.sort((a, b) => a.timestamp - b.timestamp);
  return items;
}

function escapeHtml(s: string): string {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

function escapeAttr(s: string): string {
  return s.replace(/"/g, '&quot;');
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function senderLabel(senderId: string | undefined): string {
  if (!senderId) return '';
  const color = colorForSenderId(senderId);
  return `<div class="bubble-sender" style="color:${color}">${escapeHtml(senderId)}</div>`;
}

function progressBar(done: number, total: number): string {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return `<div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>`;
}

function hashRow(label: string, hash: string): string {
  return `
    <div class="hash-row">
      <span class="hash-label">${label}:</span>
      <code class="hash">${hash}</code>
      <button type="button" class="copy-btn" data-copy="${escapeAttr(hash)}">copy</button>
    </div>`;
}

const STATUS_ICON: Record<OutgoingTextMessage['status'], string> = {
  sending: '🕓',
  sent: '✓',
  error: '⚠️',
};

function renderTextBubble(item: Extract<ChatItem, { kind: 'text' }>): string {
  const statusIcon = item.direction === 'out' ? STATUS_ICON[item.msg.status] : '';
  const isError = item.direction === 'out' && item.msg.status === 'error';
  return `
    <div class="msg-row msg-row--${item.direction}">
      <div class="bubble bubble--${item.direction}${isError ? ' bubble--error' : ''}">
        ${senderLabel(item.msg.senderId)}
        <div class="bubble-text">${escapeHtml(item.msg.text)}</div>
        <div class="bubble-meta"><span class="time">${formatTime(item.timestamp)}</span>${statusIcon ? `<span class="ticks">${statusIcon}</span>` : ''}</div>
      </div>
    </div>`;
}

const OUTGOING_FILE_STATUS_LABEL: Record<OutgoingFileEntry['status'], string> = {
  sending: 'sending…',
  sent: 'sent ✅',
  cancelled: 'cancelled ✕',
  error: 'error ⚠️',
};

function renderOutgoingFileBubble(item: Extract<ChatItem, { kind: 'file'; direction: 'out' }>): string {
  const f = item.file;
  const cancelButton =
    f.status === 'sending'
      ? `<button type="button" class="cancel-send-btn" data-cancel-transfer-id="${escapeAttr(f.id)}">Cancel</button>`
      : '';
  return `
    <div class="msg-row msg-row--out">
      <div class="bubble bubble--out bubble--file">
        ${senderLabel(f.senderId)}
        <div class="file-name">📎 ${escapeHtml(f.fileName)}</div>
        ${progressBar(f.sentChunks, f.totalChunks)}
        <div class="file-meta">${f.sentChunks}/${f.totalChunks} chunks · ${OUTGOING_FILE_STATUS_LABEL[f.status]}</div>
        ${hashRow('File hash', f.localHash)}
        ${hashRow('Name hash', f.nameHash)}
        <div class="bubble-meta">${cancelButton}<span class="time">${formatTime(item.timestamp)}</span></div>
      </div>
    </div>`;
}

function renderIncomingFileBubble(item: Extract<ChatItem, { kind: 'file'; direction: 'in' }>): string {
  const f = item.file;
  const totalLabel = f.totalChunks >= 0 ? String(f.totalChunks) : '?';
  const downloadLink =
    f.completed && f.url
      ? `<a href="${f.url}" download="${escapeAttr(f.fileName)}" class="download-link">Download</a>`
      : '';
  const contentHash = f.completed && f.receivedHash ? hashRow('File hash', f.receivedHash) : '';
  const nameHash = f.nameHash ? hashRow('Name hash', f.nameHash) : '';
  return `
    <div class="msg-row msg-row--in">
      <div class="bubble bubble--in bubble--file">
        ${senderLabel(f.senderId)}
        <div class="file-name">📎 ${escapeHtml(f.fileName || '(waiting for header…)')}</div>
        ${progressBar(f.receivedChunks, Math.max(f.totalChunks, 0))}
        <div class="file-meta">${f.receivedChunks}/${totalLabel} chunks${f.completed ? ' · complete ✅' : ' · receiving…'}</div>
        ${downloadLink}
        ${contentHash}
        ${nameHash}
        <div class="bubble-meta"><span class="time">${formatTime(item.timestamp)}</span></div>
      </div>
    </div>`;
}

export function renderChatTimeline(container: HTMLElement, state: AppState): void {
  const items = buildTimeline(state);

  if (items.length === 0) {
    container.innerHTML = '<p class="empty-chat">No messages yet.<br/><br/>Turn up the volume to send messages 🔊</p>';
    return;
  }

  const wasNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 80;

  container.innerHTML = items
    .map((item) => {
      if (item.kind === 'text') return renderTextBubble(item);
      return item.direction === 'out' ? renderOutgoingFileBubble(item) : renderIncomingFileBubble(item);
    })
    .join('');

  if (wasNearBottom) container.scrollTop = container.scrollHeight;
}
