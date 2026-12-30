export type Bytes = Uint8Array<ArrayBuffer>;
export const concat = (...parts: (Uint8Array | number[])[]): Bytes => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
export const ascii = (s: string): Bytes => Uint8Array.from(s, (c) => c.charCodeAt(0) & 255);
export const text = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));
export const u16be = (v: number) => [(v >> 8) & 255, v & 255];
export const u32be = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
export const u32le = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
export const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

async function through(data: Uint8Array | ReadableStream<Uint8Array>, t: CompressionStream | DecompressionStream): Promise<Bytes> {
  const src = data instanceof Uint8Array ? new Blob([data as Bytes]).stream() : data;
  return new Uint8Array(await new Response(src.pipeThrough(t as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array>)).arrayBuffer());
}
/** zlib (RFC 1950) streams, produced by the browser's native implementation. */
export const deflate = (d: Uint8Array | ReadableStream<Uint8Array>) => through(d, new CompressionStream('deflate'));
export const inflate = (d: Uint8Array) => through(d, new DecompressionStream('deflate'));

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
export function crc32(...parts: Uint8Array[]): number {
  let c = 0xffffffff;
  for (const p of parts) for (let i = 0; i < p.length; i++) c = CRC[(c ^ p[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
