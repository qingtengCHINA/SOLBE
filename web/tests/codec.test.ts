import { mkdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SPACES, readICC, spaceProfile, writeICC } from '../src/codec/icc';
import { TAG, exifBlock, exportExif, parseExif } from '../src/codec/exif';
import { decodePNG16, encodePNG, readPNGInfo } from '../src/codec/png';
import { decodePlainTIFF, encodeTIFF } from '../src/codec/tiff';
import { encodeEXR, toHalf } from '../src/codec/exr';
import { readJPEG, readWebP, tagJPEG, tagWebP } from '../src/codec/containers';
import type { OutputSpace } from '../src/engine/params';

const W = 53, H = 37, N = W * H * 3;
const u16 = Uint16Array.from({ length: N }, (_, i) => (i * 7919 + ((i * i) >> 3)) & 65535);
const u8 = Uint8Array.from(u16, (v) => v >> 8), f32 = Float32Array.from(u16, (v) => (v / 9000) ** 2 - 0.1);
const src = { image: new Map([[TAG.Make, { type: 2, value: 'ACME' }], [0x927c, { type: 7, value: new Uint8Array(9) }]]), photo: new Map([[TAG.Exposure, { type: 5, value: [[1, 250]] as [number, number][] }], [0x927c, { type: 7, value: new Uint8Array(900) }]]), gps: new Map([[2, { type: 5, value: [[55, 1], [52, 1], [0, 1]] as [number, number][] }]]) };
const exif = (gps = false) => exportExif(src, { width: W, height: H, sRGB: false, keep: true, gps });
// Files are also written out so that independent decoders can check them (tests/verify.py).
const dir = process.env.SOLBE_SAMPLES;
const save = (n: string, b: Uint8Array | Uint8Array<ArrayBuffer>) => { if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(`${dir}/${n}`, b); } };

describe('codecs', () => {
  it('stores PNG, TIFF and EXR samples exactly', async () => {
    const icc = writeICC('Display P3'), x = exif();
    save('raw.u16', new Uint8Array(u16.buffer)); save('raw.f32', new Uint8Array(f32.buffer));
    const png = await encodePNG(u16, W, H, icc, exifBlock(x)); save('p16.png', png);
    const info = await readPNGInfo(png);
    expect([...(await decodePNG16(info))]).toEqual([...u16]);
    expect(readICC(info.icc!).name).toBe('Display P3');
    save('p8.png', await encodePNG(u8, W, H, icc, null));
    for (const [name, d] of [['t8', u8], ['t16', u16], ['t32', f32]] as const) {
      const t = await encodeTIFF(d instanceof Uint8Array ? new Uint8ClampedArray(d) : d, W, H, icc, x); save(`${name}.tif`, t);
      const back = (await decodePlainTIFF(t))!;
      expect([...back.data]).toEqual([...d]);
      expect(parseExif(t)!.photo.get(TAG.Exposure)!.value).toEqual([[1, 250]]);
    }
    save('half.exr', await encodeEXR(f32, W, H, [...SPACES.ACEScg.xy, ...SPACES.ACEScg.white], true));
    save('float.exr', await encodeEXR(f32, W, H, [...SPACES.ACEScg.xy, ...SPACES.ACEScg.white], false));
    expect([0, 1, 0.5, 65504, -2, 1e9].map(toHalf)).toEqual([0, 0x3c00, 0x3800, 0x7bff, 0xc000, 0x7bff]);
  });
  it('writes ICC profiles that read back to the same colours', () => {
    for (const s of Object.keys(SPACES).filter((k) => k !== 'Adobe RGB') as OutputSpace[]) {
      const a = spaceProfile(s), b = readICC(writeICC(s));
      a.toWorking.flat().forEach((v, i) => expect(b.toWorking.flat()[i]).toBeCloseTo(v, 3));
      for (const v of [0, 0.01, 0.2, 0.7, 1]) expect(b.curves[1](v)).toBeCloseTo(a.curves[1](v), 4);
      const white = b.toWorking.map((r) => r[0] + r[1] + r[2]);
      white.forEach((v) => expect(v).toBeCloseTo(1, 2));
    }
  });
  it('drops location and maker notes unless location is requested', () => {
    const plain = parseExif(exifBlock(exif()))!, located = parseExif(exifBlock(exif(true)))!;
    expect(plain.gps.size).toBe(0); expect(located.gps.size).toBe(1);
    expect(plain.photo.has(0x927c)).toBe(false); expect(plain.image.get(TAG.Make)!.value).toBe('ACME');
    expect(parseExif(exifBlock(exportExif(src, { width: 1, height: 1, sRGB: true, keep: false, gps: true })))!.image.has(TAG.Make)).toBe(false);
  });
  it('tags JPEG and WebP containers', () => {
    const icc = writeICC('ProPhoto RGB'), block = exifBlock(exif());
    const j = readJPEG(tagJPEG(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), icc, block));
    expect(j.icc!.length).toBe(icc.length); expect(parseExif(j.exif!)!.image.get(TAG.Make)!.value).toBe('ACME');
    const w = readWebP(tagWebP(Uint8Array.from([...'RIFF\x0c\0\0\0WEBPVP8 \0\0\0\0'].map((c) => c.charCodeAt(0))), 4, 4, icc, block));
    expect(w.icc!.length).toBe(icc.length); expect(w.exif!.length).toBe(block.length);
  });
});
