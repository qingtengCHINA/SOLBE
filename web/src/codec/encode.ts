/** Turns rendered pixels into a finished file. */
import { SPACES, writeICC } from './icc';
import type { Rendered } from '../render/engine';
import { type Bytes, ascii, concat, u32le } from './bytes';
import { type Exif, exifBlock, exportExif } from './exif';
import { encodePNG } from './png';
import { encodeTIFF } from './tiff';
import { encodeEXR } from './exr';
import { retagAVIF, tagJPEG, tagWebP, wrapJXL } from './containers';
import { type ExportOptions, format, isLinear, isLossless } from './formats';

function rgba(img: Rendered): ImageData {
  const { width: w, height: h, data } = img, out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, p = 0; p < out.length; i += 3, p += 4) { out[p] = data[i]; out[p + 1] = data[i + 1]; out[p + 2] = data[i + 2]; out[p + 3] = 255; }
  return new ImageData(out, w, h);
}
function rgba16(img: Rendered, depth: 10 | 12) {
  const { width, height, data } = img, max = 2 ** depth - 1, out = new Uint16Array(width * height * 4);
  for (let i = 0, p = 0; p < out.length; i += 3, p += 4) { for (let c = 0; c < 3; c++) out[p + c] = Math.round((data[i + c] * max) / 65535); out[p + 3] = max; }
  return { data: out, width, height };
}

export async function encodeImage(img: Rendered, o: ExportOptions, source: Exif | null, onProgress?: (f: number) => void): Promise<Blob> {
  const { width: w, height: h } = img, f = format(o.format), lossless = isLossless(o), linear = isLinear(o);
  const exif = exportExif(source, { width: w, height: h, sRGB: o.space === 'sRGB' && !linear, keep: o.keepExif, gps: o.keepGps });
  const icc = writeICC(o.space, linear), block = exifBlock(exif);
  let out: Bytes;
  switch (o.format) {
    case 'tiff': out = await encodeTIFF(img.data, w, h, icc, exif, onProgress); break;
    case 'png': out = await encodePNG(img.data as Uint8ClampedArray, w, h, icc, block); break;
    case 'exr': { const s = SPACES[o.space]; out = await encodeEXR(img.data as Float32Array, w, h, [...s.xy, ...s.white], o.depth === 16, onProgress); break; }
    case 'jpeg': {
      const { default: encode } = await import('@jsquash/jpeg/encode.js');
      const full = o.quality >= 90;
      out = tagJPEG(new Uint8Array(await encode(rgba(img), { quality: o.quality, auto_subsample: false, chroma_subsample: full ? 1 : 2 })), icc, block);
      break;
    }
    case 'webp': {
      if (Math.max(w, h) > 16383) throw new Error('webp-size');
      const { default: encode } = await import('@jsquash/webp/encode.js');
      out = tagWebP(new Uint8Array(await encode(rgba(img), lossless ? { lossless: 1, quality: 75, method: 4, exact: 1 } : { quality: o.quality, method: 5, use_sharp_yuv: 1 })), w, h, icc, block);
      break;
    }
    case 'avif': {
      const { default: encode } = await import('@jsquash/avif/encode.js');
      const q = lossless ? { lossless: true, speed: 7 } : { quality: o.quality, speed: 7, subsample: o.quality >= 90 ? 3 : 1 };
      const raw = o.depth === 8 ? await encode(rgba(img), { ...q, bitDepth: 8 }) : await encode(rgba16(img, o.depth as 10 | 12), { ...q, bitDepth: o.depth as 10 | 12 });
      out = retagAVIF(new Uint8Array(raw), o.space);
      break;
    }
    case 'jxl': {
      const { default: encode } = await import('@jsquash/jxl/encode.js');
      out = wrapJXL(new Uint8Array(await encode(rgba(img), lossless ? { lossless: true, quality: 100, effort: 4 } : { quality: o.quality, effort: 5 })), block);
      break;
    }
    case 'bmp': out = encodeBMP(img.data as Uint8ClampedArray, w, h); break;
  }
  onProgress?.(1);
  return new Blob([out], { type: f.mime });
}
function encodeBMP(d: Uint8ClampedArray, w: number, h: number): Bytes {
  const row = Math.ceil((w * 3) / 4) * 4, px = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) for (let x = 0, o = (h - 1 - y) * row, i = y * w * 3; x < w; x++, o += 3, i += 3) { px[o] = d[i + 2]; px[o + 1] = d[i + 1]; px[o + 2] = d[i]; }
  return concat(ascii('BM'), u32le(54 + px.length), u32le(0), u32le(54), u32le(40), u32le(w), u32le(h), [1, 0, 24, 0], u32le(0), u32le(px.length), u32le(11811), u32le(11811), u32le(0), u32le(0), px);
}
