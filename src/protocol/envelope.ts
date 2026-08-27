/**
 * Application-level framing on top of ggwave. With a max payload of ~140
 * bytes per message, a one-character prefix + '|'-separated fields is used
 * instead of JSON, to minimize overhead (every byte counts, especially for
 * files whose content is already base64 with +33% expansion).
 *
 *   T|<senderId>|<text>                                          normal text message
 *   H|<transferId>|<totalChunks>|<fileName>|<fileSize>|<mimeType>|<senderId>   file header
 *   D|<transferId>|<chunkIndex>|<base64Payload>                  data chunk (no senderId: already traveled in the header)
 *
 * senderId travels as "name#discriminator" (see identity/identity.ts) — it's
 * plain text, visible to anyone listening, just like the rest of the
 * message: it's not an authentication mechanism, just "who published this"
 * from the point of view of another client of this same app.
 */

/** Compile-time constant of the ggwave binding, doesn't vary by protocol. */
export const MAX_GGWAVE_PAYLOAD_BYTES = 140;

const FIELD_SEP = '|';
const MAX_FILE_NAME_BYTES = 48;
const MAX_TRANSFER_ID_DIGITS = 4;
// No file size limit (see protocol/fileTransfer.ts), so the number of chunks
// for a large file no longer has a safely assumable low ceiling — 9 digits
// (up to ~10^9 chunks) leaves plenty of margin at almost no cost to
// per-chunk throughput.
const MAX_CHUNK_INDEX_DIGITS = 9;

export type Envelope = TextEnvelope | FileHeaderEnvelope | FileChunkEnvelope;

export interface TextEnvelope {
  type: 'text';
  senderId: string;
  text: string;
}

export interface FileHeaderEnvelope {
  type: 'file-header';
  transferId: string;
  totalChunks: number;
  fileName: string;
  fileSize: number;
  mimeType: string;
  senderId: string;
}

export interface FileChunkEnvelope {
  type: 'file-chunk';
  transferId: string;
  index: number;
  data: string; // base64
}

/** No free-text field may contain '|': it would break the field split on the other side. */
function stripFieldSep(s: string): string {
  return s.replace(/\|/g, '_');
}

function truncateUtf8(s: string, maxBytes: number): string {
  const bytes = new TextEncoder().encode(s);
  if (bytes.length <= maxBytes) return s;
  if (maxBytes <= 0) return '';
  return new TextDecoder().decode(bytes.slice(0, maxBytes));
}

/**
 * Exported because txPipeline needs to hash EXACTLY the same name that
 * actually travels over sound (see the nameHash comment in
 * txPipeline.sendFile) — if the sender hashed the original untruncated name
 * while it gets truncated here for transmission, the hash shown on the
 * sender's side would never match the receiver's for long names.
 *
 * Truncates while preserving the extension: blindly truncating by position
 * (as it used to) would eat the trailing ".jpeg"/".pdf" off any long
 * descriptive name (e.g. the typical phone photo filename), leaving the
 * receiver with a file with no extension — the browser still downloads it
 * fine (the real mimeType travels separately, untruncated), but the OS no
 * longer knows what to open it with. Here the "descriptive" part of the name
 * is trimmed and the full extension is appended at the end, as long as it
 * fits the byte budget.
 */
export function sanitizeFileName(name: string): string {
  const noSep = stripFieldSep(name);
  if (new TextEncoder().encode(noSep).length <= MAX_FILE_NAME_BYTES) return noSep;

  const dotIndex = noSep.lastIndexOf('.');
  const hasExt = dotIndex > 0 && dotIndex < noSep.length - 1; // dotIndex=0 would be a dotfile like ".gitignore", not an extension
  const ext = hasExt ? noSep.slice(dotIndex) : '';
  const extBytes = new TextEncoder().encode(ext).length;

  if (hasExt && extBytes < MAX_FILE_NAME_BYTES) {
    return truncateUtf8(noSep.slice(0, dotIndex), MAX_FILE_NAME_BYTES - extBytes) + ext;
  }
  // No recognizable extension, or the extension alone already eats the
  // entire budget (pathological name): same behavior as before, plain truncation.
  return truncateUtf8(noSep, MAX_FILE_NAME_BYTES);
}

export function encodeTextEnvelope(text: string, senderId: string): string {
  return ['T', stripFieldSep(senderId), text].join(FIELD_SEP);
}

/**
 * mimeType used to have no cap at all (unlike fileName, already trimmed to
 * MAX_FILE_NAME_BYTES): long, real MIME types (e.g. a .docx's
 * "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
 * 74 bytes) pushed the whole header past MAX_GGWAVE_PAYLOAD_BYTES, and
 * playPayload() rejected the send before a single note sounded — the file
 * failed outright, unrelated to its size. Here the mimeType is dynamically
 * trimmed to whatever's left of the 140-byte budget once the rest of the
 * fields are in place (which vary: transferId, chunks, name, size, sender),
 * instead of assuming a fixed cap that in the worst case (long name and
 * sender) would still fall short. mimeType is purely informational for the
 * receiver's Blob — truncating or emptying it breaks nothing.
 */
export function encodeFileHeaderEnvelope(header: Omit<FileHeaderEnvelope, 'type'>): string {
  const transferId = header.transferId;
  const totalChunks = String(header.totalChunks);
  const fileName = sanitizeFileName(header.fileName);
  const fileSize = String(header.fileSize);
  const senderId = stripFieldSep(header.senderId);

  const skeletonBytes = new TextEncoder().encode(
    ['H', transferId, totalChunks, fileName, fileSize, '', senderId].join(FIELD_SEP),
  ).length;
  const mimeTypeBudget = Math.max(0, MAX_GGWAVE_PAYLOAD_BYTES - skeletonBytes);
  const mimeType = truncateUtf8(stripFieldSep(header.mimeType || 'application/octet-stream'), mimeTypeBudget);

  return ['H', transferId, totalChunks, fileName, fileSize, mimeType, senderId].join(FIELD_SEP);
}

export function encodeFileChunkEnvelope(chunk: Omit<FileChunkEnvelope, 'type'>): string {
  return ['D', chunk.transferId, String(chunk.index), chunk.data].join(FIELD_SEP);
}

export function parseEnvelope(raw: string): Envelope | null {
  if (!raw) return null;
  const sep = raw.indexOf(FIELD_SEP);
  const kind = sep === -1 ? raw : raw.slice(0, sep);

  if (kind === 'T') {
    // "T|<senderId>|<text>" — the text may legitimately contain '|', so only
    // senderId is trimmed by position; the rest is the entire message.
    const rest = sep === -1 ? '' : raw.slice(sep + 1);
    const senderSep = rest.indexOf(FIELD_SEP);
    if (senderSep === -1) return null;
    return { type: 'text', senderId: rest.slice(0, senderSep), text: rest.slice(senderSep + 1) };
  }

  if (kind === 'H') {
    const parts = raw.split(FIELD_SEP);
    if (parts.length < 7) return null;
    const [, transferId, totalChunksStr, fileName, fileSizeStr, mimeType, senderId] = parts;
    const totalChunks = Number(totalChunksStr);
    const fileSize = Number(fileSizeStr);
    if (!Number.isFinite(totalChunks) || !Number.isFinite(fileSize)) return null;
    return { type: 'file-header', transferId, totalChunks, fileName, fileSize, mimeType, senderId };
  }

  if (kind === 'D') {
    const parts = raw.split(FIELD_SEP);
    if (parts.length < 4) return null;
    const [, transferId, indexStr, ...dataParts] = parts;
    const index = Number(indexStr);
    if (!Number.isFinite(index)) return null;
    return { type: 'file-chunk', transferId, index, data: dataParts.join(FIELD_SEP) };
  }

  return null;
}

/** Byte budget computed from the real framing overhead, not a made-up number. */
const CHUNK_PREFIX_OVERHEAD =
  'D'.length + FIELD_SEP.length + MAX_TRANSFER_ID_DIGITS + FIELD_SEP.length + MAX_CHUNK_INDEX_DIGITS + FIELD_SEP.length;

export const FILE_CHUNK_BASE64_BUDGET = MAX_GGWAVE_PAYLOAD_BYTES - CHUNK_PREFIX_OVERHEAD;
/** Raw file bytes that fit in one chunk, respecting base64's 4/3 expansion. */
export const FILE_CHUNK_RAW_BYTES = Math.floor(FILE_CHUNK_BASE64_BUDGET / 4) * 3;

/**
 * Text bytes available for a T|... message given a specific senderId (its
 * length varies with the chosen username). Used to guide the user in the
 * UI; the real guarantee is the length check in txPipeline before playing
 * any payload.
 */
export function maxTextBytesFor(senderId: string): number {
  const overhead = 'T'.length + FIELD_SEP.length + new TextEncoder().encode(senderId).length + FIELD_SEP.length;
  return Math.max(0, MAX_GGWAVE_PAYLOAD_BYTES - overhead);
}

/**
 * Generated in the UI layer (not inside txPipeline) so the transfer id
 * exists BEFORE the send starts — so a "cancel" button can reference it from
 * the card's very first render.
 */
export function generateTransferId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(2));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
