import { FILE_CHUNK_RAW_BYTES, type FileChunkEnvelope, type FileHeaderEnvelope } from './envelope';
import { bytesToBase64, base64ToBytes } from '../utils/base64';
import { sha256Hex } from '../utils/hash';
import type { Bytes } from '../utils/typedArray';

/**
 * No file size limit: any File can be selected and sent. Given ggwave's real
 * throughput (~8-16 bytes/sec over the payload, which already includes
 * base64 expansion), large files can take a long time — that's why the UI
 * shows a real duration estimate (estimateFileTransferSeconds, in
 * txPipeline) before confirming the send, instead of blocking with an
 * arbitrary cap.
 */

/** Splits a File into base64 chunks that fit ggwave's payload budget. */
export async function chunkFile(file: File): Promise<string[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += FILE_CHUNK_RAW_BYTES) {
    chunks.push(bytesToBase64(bytes.subarray(i, i + FILE_CHUNK_RAW_BYTES)));
  }
  // An empty file still sends 1 empty chunk, so totalChunks=0 doesn't need to
  // be modeled as a special case during reassembly.
  return chunks.length > 0 ? chunks : [''];
}

export interface TransferProgress {
  transferId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  totalChunks: number;
  receivedChunks: number;
}

export interface CompletedTransfer {
  transferId: string;
  fileName: string;
  mimeType: string;
  url: string;
  /** SHA-256 hash computed locally over the reassembled bytes. Never traveled over sound. */
  receivedHash: string;
}

interface TransferState {
  transferId: string;
  totalChunks: number; // -1 = header hasn't arrived yet
  fileName: string;
  fileSize: number;
  mimeType: string;
  chunks: Map<number, Bytes>;
  completed: boolean;
}

function makeUnknownState(transferId: string): TransferState {
  return {
    transferId,
    totalChunks: -1,
    fileName: '',
    fileSize: 0,
    mimeType: '',
    chunks: new Map(),
    completed: false,
  };
}

function concatBytes(chunks: Bytes[]): Bytes {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out: Bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Reassembles file transfers received over sound from their headers and
 * chunks. No ACK/retry (simplex channel): if a chunk is missing, the
 * transfer stays incomplete indefinitely — the progress visible in the UI is
 * the only thing that informs the user, who decides whether to retry
 * manually.
 */
export class TransferManager {
  private transfers = new Map<string, TransferState>();
  private onProgress: (p: TransferProgress) => void;
  private onComplete: (c: CompletedTransfer) => void;

  constructor(onProgress: (p: TransferProgress) => void, onComplete: (c: CompletedTransfer) => void) {
    this.onProgress = onProgress;
    this.onComplete = onComplete;
  }

  ingestHeader(h: Omit<FileHeaderEnvelope, 'type'>): void {
    const existing = this.transfers.get(h.transferId);
    if (existing?.completed) return;
    const state: TransferState = {
      transferId: h.transferId,
      totalChunks: h.totalChunks,
      fileName: h.fileName,
      fileSize: h.fileSize,
      mimeType: h.mimeType,
      chunks: existing?.chunks ?? new Map(),
      completed: false,
    };
    this.transfers.set(h.transferId, state);
    this.emitProgress(state);
    void this.tryFinalize(h.transferId);
  }

  ingestChunk(c: Omit<FileChunkEnvelope, 'type'>): void {
    let state = this.transfers.get(c.transferId);
    if (state?.completed) return;
    if (!state) {
      state = makeUnknownState(c.transferId);
      this.transfers.set(c.transferId, state);
    }
    state.chunks.set(c.index, base64ToBytes(c.data));
    this.emitProgress(state);
    void this.tryFinalize(c.transferId);
  }

  private emitProgress(state: TransferState): void {
    this.onProgress({
      transferId: state.transferId,
      fileName: state.fileName,
      fileSize: state.fileSize,
      mimeType: state.mimeType,
      totalChunks: state.totalChunks,
      receivedChunks: state.chunks.size,
    });
  }

  private async tryFinalize(transferId: string): Promise<void> {
    const state = this.transfers.get(transferId);
    if (!state || state.completed) return;
    if (state.totalChunks < 0 || state.chunks.size !== state.totalChunks) return;

    const ordered: Bytes[] = [];
    for (let i = 0; i < state.totalChunks; i++) {
      const chunk = state.chunks.get(i);
      if (!chunk) return; // shouldn't happen given the size check above
      ordered.push(chunk);
    }

    state.completed = true;
    const assembled = concatBytes(ordered);
    const blob = new Blob([assembled], { type: state.mimeType || 'application/octet-stream' });
    // Hash computed locally over the reassembled data — never over partial
    // data, since this computation only runs after the completeness check above.
    const receivedHash = await sha256Hex(assembled);

    this.onComplete({
      transferId: state.transferId,
      fileName: state.fileName,
      mimeType: state.mimeType,
      url: URL.createObjectURL(blob),
      receivedHash,
    });
  }

  reset(): void {
    this.transfers.clear();
  }
}
