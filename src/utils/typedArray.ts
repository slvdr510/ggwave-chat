/**
 * Explicit alias for "Uint8Array backed by a real ArrayBuffer" (not a
 * SharedArrayBuffer). The bare name "Uint8Array", used as a type, resolves
 * to Uint8Array<ArrayBufferLike> in this version of TypeScript, which is too
 * wide to pass to APIs like crypto.subtle.digest() or the Blob constructor
 * (they expect ArrayBufferView<ArrayBuffer> / BlobPart).
 */
export type Bytes = Uint8Array<ArrayBuffer>;

/**
 * Reinterprets a typed array's raw bytes as another type (same pattern the
 * official ggwave-js example uses to go between Web Audio's Float32Array and
 * the Int8Array that encode()/decode() expect). Not a numeric conversion:
 * it copies bytes, not values.
 */
export function convertTypedArray<T extends Float32Array | Int8Array | Uint8Array>(
  src: Float32Array | Int8Array | Uint8Array,
  ctor: { new (buffer: ArrayBuffer): T },
): T {
  const buffer = new ArrayBuffer(src.byteLength);
  new (src.constructor as { new (buffer: ArrayBuffer): typeof src })(buffer).set(src as never);
  return new ctor(buffer);
}
