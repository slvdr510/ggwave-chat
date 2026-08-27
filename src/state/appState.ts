/**
 * Minimal pub/sub store, no framework. Everything in memory — lost on page
 * reload, as requested by the user.
 */

export interface IncomingTextMessage {
  id: string;
  /** "name#discriminator" of whoever sent it (traveled as plain text inside the message itself). */
  senderId: string;
  text: string;
  timestamp: number;
}

export interface OutgoingTextMessage {
  id: string;
  /** Own identity at the time of sending — doesn't need to travel back, we already know it. */
  senderId: string;
  text: string;
  timestamp: number;
  status: 'sending' | 'sent' | 'error';
}

export interface OutgoingFileEntry {
  id: string; // = transferId
  senderId: string;
  fileName: string; // extension included
  fileSize: number;
  /** Hash of the file's content, computed locally. */
  localHash: string;
  /** Hash of the file name (with extension), computed locally. */
  nameHash: string;
  sentChunks: number;
  totalChunks: number;
  status: 'sending' | 'sent' | 'cancelled' | 'error';
  timestamp: number;
}

export interface IncomingFileEntry {
  id: string; // = transferId
  /** "name#discriminator" as it arrived in the header. */
  senderId?: string;
  fileName: string; // extension included, as it arrived in the header
  fileSize: number;
  totalChunks: number; // -1 = header hasn't arrived yet
  receivedChunks: number;
  completed: boolean;
  url?: string;
  /** Hash of the reassembled content, computed locally — only once complete. */
  receivedHash?: string;
  /** Hash of the received file name (with extension) — available as soon as the header arrives. */
  nameHash?: string;
  timestamp: number;
}

export interface AppState {
  micPermission: 'unknown' | 'granted' | 'denied';
  audioContextState: AudioContextState | 'unstarted';
  lastDecodeError: string | null;
  listening: boolean;
  /**
   * Text messages LISTENED to. Never called for own text: the echo gate
   * (audio/echoGate.ts) prevents the RX capture from decoding anything while
   * the own speaker is playing, so this list structurally never contains
   * content this client itself emitted.
   */
  incomingTextHistory: IncomingTextMessage[];
  /**
   * Text messages SENT by this client. Added directly from the "send"
   * action (not from the RX decoder), so they have nothing to do with the
   * echo gate — it's simply what any chat shows: what you sent.
   */
  outgoingTextHistory: OutgoingTextMessage[];
  outgoingFiles: OutgoingFileEntry[];
  incomingFiles: IncomingFileEntry[];
}

type Listener = () => void;

const listeners = new Set<Listener>();

let state: AppState = {
  micPermission: 'unknown',
  audioContextState: 'unstarted',
  lastDecodeError: null,
  listening: false,
  incomingTextHistory: [],
  outgoingTextHistory: [],
  outgoingFiles: [],
  incomingFiles: [],
};

function notify(): void {
  for (const fn of listeners) fn();
}

export function subscribe(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getState(): Readonly<AppState> {
  return state;
}

export function setMicPermission(v: AppState['micPermission']): void {
  state = { ...state, micPermission: v };
  notify();
}

export function setAudioContextState(v: AppState['audioContextState']): void {
  state = { ...state, audioContextState: v };
  notify();
}

export function setLastDecodeError(v: string | null): void {
  state = { ...state, lastDecodeError: v };
  notify();
}

export function setListening(v: boolean): void {
  state = { ...state, listening: v };
  notify();
}

export function addIncomingTextMessage(senderId: string, text: string): void {
  const msg: IncomingTextMessage = { id: crypto.randomUUID(), senderId, text, timestamp: Date.now() };
  state = { ...state, incomingTextHistory: [...state.incomingTextHistory, msg] };
  notify();
}

/** Called when "send" is tapped, before the sound finishes playing. Returns the id to update its status afterward. */
export function addOutgoingTextMessage(senderId: string, text: string): string {
  const id = crypto.randomUUID();
  const msg: OutgoingTextMessage = { id, senderId, text, timestamp: Date.now(), status: 'sending' };
  state = { ...state, outgoingTextHistory: [...state.outgoingTextHistory, msg] };
  notify();
  return id;
}

export function setOutgoingTextStatus(id: string, status: OutgoingTextMessage['status']): void {
  const list = state.outgoingTextHistory.map((m) => (m.id === id ? { ...m, status } : m));
  state = { ...state, outgoingTextHistory: list };
  notify();
}

/** Generic merge: creates the entry with makeDefault()'s defaults if this id is seen for the first time. */
function mergeById<T extends { id: string }>(
  list: T[],
  patch: Partial<T> & { id: string },
  makeDefault: (id: string) => T,
): T[] {
  const idx = list.findIndex((x) => x.id === patch.id);
  const base = idx === -1 ? makeDefault(patch.id) : list[idx];
  const merged: T = { ...base, ...patch };
  const next = [...list];
  if (idx === -1) next.push(merged);
  else next[idx] = merged;
  return next;
}

const emptyOutgoingFile = (id: string): OutgoingFileEntry => ({
  id,
  senderId: '',
  fileName: '',
  fileSize: 0,
  localHash: '',
  nameHash: '',
  sentChunks: 0,
  totalChunks: 0,
  status: 'sending',
  timestamp: Date.now(),
});

export function upsertOutgoingFile(patch: Partial<OutgoingFileEntry> & { id: string }): void {
  state = { ...state, outgoingFiles: mergeById(state.outgoingFiles, patch, emptyOutgoingFile) };
  notify();
}

const emptyIncomingFile = (id: string): IncomingFileEntry => ({
  id,
  fileName: '',
  fileSize: 0,
  totalChunks: -1,
  receivedChunks: 0,
  completed: false,
  timestamp: Date.now(),
});

/**
 * Because of the echo gate, this function never fires for the client's own
 * chunks/files being emitted. Accepts a partial patch (merged onto the
 * existing entry, or onto an empty entry if this transferId is seen for the
 * first time) because the header and data chunks can arrive in any order.
 */
export function upsertIncomingFile(patch: Partial<IncomingFileEntry> & { id: string }): void {
  state = { ...state, incomingFiles: mergeById(state.incomingFiles, patch, emptyIncomingFile) };
  notify();
}

export function clearHistory(): void {
  for (const f of state.incomingFiles) {
    if (f.url) URL.revokeObjectURL(f.url);
  }
  state = {
    ...state,
    incomingTextHistory: [],
    outgoingTextHistory: [],
    outgoingFiles: [],
    incomingFiles: [],
  };
  notify();
}
