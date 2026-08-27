import type { Bytes } from './typedArray';

/**
 * Content hash for file integrity verification.
 *
 * IMPORTANT: this hash never travels over the sound channel and the app
 * never compares it automatically. It's computed independently on each end
 * (sender over the original file, receiver over the reassembled file) and
 * shown on screen for the two people to compare by eye, outside the app. If
 * the hash traveled over the same unreliable audio channel that it's meant
 * to audit, an automatic comparison would give a false sense of verified
 * integrity.
 */
export async function sha256Hex(bytes: Bytes): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Hash of the file's NAME (extension included), computed with the same
 * local-only approach as sha256Hex: it never travels over sound other than
 * as plain text inside the header (H|...), and each side recomputes it on
 * its own from the name it has — the sender over the original name, the
 * receiver over the name as it arrived in the header — to compare by eye,
 * same as the content hash.
 */
export async function sha256HexOfText(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text));
}
