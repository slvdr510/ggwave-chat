import { getAudioContext, ensureRunning } from './audioContextSingleton';
import { armGate } from './echoGate';
import { encodeText, initGgwave } from '../ggwave/ggwaveClient';
import { convertTypedArray } from '../utils/typedArray';
import {
  encodeTextEnvelope,
  encodeFileHeaderEnvelope,
  encodeFileChunkEnvelope,
  sanitizeFileName,
  MAX_GGWAVE_PAYLOAD_BYTES,
} from '../protocol/envelope';
import { chunkFile } from '../protocol/fileTransfer';
import { sha256Hex, sha256HexOfText } from '../utils/hash';
import { getSenderId } from '../identity/identity';

const DEFAULT_VOLUME = 15;

let txBusy = false;
export function isTxBusy(): boolean {
  return txBusy;
}

/**
 * Single playback primitive, used both by sendText() and by each chunk of
 * sendFile(). Echo self-suppression (armGate) is applied automatically to
 * file transfers with no special-case code: it's literally the same
 * pipeline.
 *
 * `signal` allows cancelling mid-playback (not just between chunks): on
 * abort, src.stop() is called immediately, so "cancel" cuts the sound right
 * away instead of waiting for the current chunk to finish.
 */
async function playPayload(
  payload: string,
  protocolId: number,
  volume = DEFAULT_VOLUME,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const payloadBytes = new TextEncoder().encode(payload).length;
  if (payloadBytes > MAX_GGWAVE_PAYLOAD_BYTES) {
    throw new Error(
      `Message too long for the sound channel (${payloadBytes}/${MAX_GGWAVE_PAYLOAD_BYTES} bytes, including your identity). Shorten it or use a shorter username.`,
    );
  }

  const ctx = await ensureRunning();
  await initGgwave(ctx.sampleRate);

  const waveform = await encodeText(payload, protocolId, volume);
  const floatWave = convertTypedArray(waveform, Float32Array);
  const durationSeconds = floatWave.length / ctx.sampleRate;

  const buffer = ctx.createBuffer(1, floatWave.length, ctx.sampleRate);
  buffer.getChannelData(0).set(floatWave);

  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.connect(ctx.destination);

  const startAt = ctx.currentTime + 0.02; // scheduling margin
  armGate(startAt, durationSeconds);

  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      src.onended = null;
      try {
        src.stop();
      } catch {
        /* already finished or never got to start — nothing to cut */
      }
      reject(new DOMException('Aborted', 'AbortError'));
    };

    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    src.onended = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    src.start(startAt);
  });
}

export async function sendText(text: string, protocolId: number): Promise<void> {
  if (txBusy) throw new Error('A send is already in progress.');
  txBusy = true;
  try {
    await playPayload(encodeTextEnvelope(text, getSenderId()), protocolId);
  } finally {
    txBusy = false;
  }
}

export type SendFileStatus = 'sending' | 'sent' | 'cancelled' | 'error';

export interface SendFileProgress {
  transferId: string;
  /** File name, extension included. */
  fileName: string;
  fileSize: number;
  sent: number;
  total: number;
  /** SHA-256 hash of the original file's content, computed locally. Never travels over sound. */
  localHash: string;
  /** SHA-256 hash of the file name (with extension), computed locally. */
  nameHash: string;
  /** "name#discriminator" of the sender — also travels in the header over sound. */
  senderId: string;
  status: SendFileStatus;
}

/**
 * `transferId` is received as a parameter (generated in the UI via
 * generateTransferId()) instead of being generated in here, so the card's
 * cancel button exists and knows which transferId to point to from BEFORE
 * the first sound starts — not just once it's already underway.
 *
 * `signal` cancels the send: if aborted mid-chunk, that chunk is cut
 * instantly (see playPayload) and the function returns normally (doesn't
 * throw) after reporting status:'cancelled' — cancelling is a deliberate
 * user action, not a failure.
 */
export async function sendFile(
  file: File,
  protocolId: number,
  transferId: string,
  onProgress: (p: SendFileProgress) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (txBusy) throw new Error('A send is already in progress.');
  txBusy = true;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // file.name already includes the extension (that's how the browser's
    // file input delivers it). nameHash is computed over the name ALREADY
    // trimmed to how it actually travels over sound (encodeFileHeaderEnvelope
    // truncates to MAX_FILE_NAME_BYTES), not over the full original name: if
    // the original were hashed, a long name would give a hash on the sender
    // side that could never match the one the receiver computes over the
    // truncated name it actually received — not due to corruption, but
    // because each side would be hashing different text.
    const transmittedFileName = sanitizeFileName(file.name);
    const [localHash, nameHash] = await Promise.all([sha256Hex(bytes), sha256HexOfText(transmittedFileName)]);

    const chunks = await chunkFile(file);
    const total = chunks.length;
    const header = {
      transferId,
      totalChunks: total,
      fileName: transmittedFileName,
      fileSize: file.size,
      mimeType: file.type,
      senderId: getSenderId(),
    };

    let sentSoFar = 0;
    const emit = (sent: number, status: SendFileStatus) => {
      sentSoFar = sent;
      onProgress({
        transferId,
        fileName: transmittedFileName,
        fileSize: file.size,
        sent,
        total,
        localHash,
        nameHash,
        senderId: header.senderId,
        status,
      });
    };

    emit(0, 'sending'); // shows the card (with local hash and cancel button) before the first sound plays

    try {
      await playPayload(encodeFileHeaderEnvelope(header), protocolId, DEFAULT_VOLUME, signal);
      for (let i = 0; i < chunks.length; i++) {
        await playPayload(encodeFileChunkEnvelope({ transferId, index: i, data: chunks[i] }), protocolId, DEFAULT_VOLUME, signal);
        emit(i + 1, 'sending');
      }
      // Header repeated at the end: mitigates losing the first one (e.g. the
      // receiver enabled "Listen" a moment too late), without implementing
      // real ACK/retry.
      await playPayload(encodeFileHeaderEnvelope(header), protocolId, DEFAULT_VOLUME, signal);
      emit(total, 'sent');
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        emit(sentSoFar, 'cancelled');
        return; // cancelling isn't an error: not re-thrown
      }
      emit(sentSoFar, 'error');
      throw err;
    }
  } finally {
    txBusy = false;
  }
}

/**
 * Measures the real duration of an encoded header and chunk (not a
 * theoretical formula disconnected from the implementation) and extrapolates
 * to the total number of messages sendFile() actually sends.
 *
 * This used to measure only one chunk and assume the header took the same
 * time — but they're messages of quite different length (the header carries
 * metadata: name, size, mimeType, sender; the chunk carries base64 data) and
 * ggwave doesn't take the same extra time per extra byte evenly, so that
 * assumption could throw off the real estimate quite a bit, especially for
 * files with few chunks where the header weighs proportionally much more of
 * the total messages. Now both are measured separately, with the file's
 * REAL fields (name/size/type) instead of a placeholder, so the measured
 * header is as close as possible to the one that actually gets transmitted.
 */
export async function estimateFileTransferSeconds(file: File, protocolId: number): Promise<number> {
  const ctx = getAudioContext();
  await initGgwave(ctx.sampleRate);

  const chunks = await chunkFile(file);

  const sampleHeader = encodeFileHeaderEnvelope({
    transferId: '0000',
    totalChunks: chunks.length,
    fileName: file.name,
    fileSize: file.size,
    mimeType: file.type,
    senderId: getSenderId(),
  });
  const sampleChunk = encodeFileChunkEnvelope({ transferId: '0000', index: 0, data: chunks[0] });

  const [headerWaveform, chunkWaveform] = await Promise.all([
    encodeText(sampleHeader, protocolId, DEFAULT_VOLUME),
    encodeText(sampleChunk, protocolId, DEFAULT_VOLUME),
  ]);
  // encodeText() returns an Int8Array — its .length is BYTES, not audio
  // samples. playPayload() already converts with convertTypedArray() before
  // dividing by sampleRate; that same step was missing here, so this was
  // dividing bytes by sampleRate instead of Float32 samples (4 bytes each) —
  // the ETA came out systematically 4x larger than the real duration
  // playPayload() actually schedules.
  const headerSeconds = convertTypedArray(headerWaveform, Float32Array).length / ctx.sampleRate;
  const chunkSeconds = convertTypedArray(chunkWaveform, Float32Array).length / ctx.sampleRate;

  // The header is sent twice (at the start and end, see sendFile) and all
  // chunks are assumed to take as long as the first — true for all except,
  // potentially, the last one if the file isn't an exact multiple of
  // FILE_CHUNK_RAW_BYTES, a minor difference compared to the rest.
  return headerSeconds * 2 + chunkSeconds * chunks.length;
}
