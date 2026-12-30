/** Opens a file into full-precision samples plus the colour transform that belongs to them. */
import { IDENTITY } from '../engine/math';
import { type Samples, type SourceImage, curveSize, sampleCurve } from '../render/source';
import { type ColorProfile, UnsupportedProfile, readICC, spaceProfile, writeICC } from './icc';
import { type Exif, TAG, parseExif } from './exif';
import { decodePNG16, encodePNG, readPNGInfo } from './png';
import { type Embedded, readISO, readJPEG, readWebP } from './containers';
import { decodePlainTIFF } from './tiff';
import { text, view } from './bytes';

export type Notice = 'lut-profile' | 'hdr' | 'cmyk' | 'eight-bit' | 'alpha';
export interface Decoded { image: SourceImage; exif: Exif | null; kind: string; bits: number; profile: string; raw: boolean; notices: Notice[] }

type Kind = 'jpeg' | 'png' | 'webp' | 'avif' | 'heic' | 'gif' | 'bmp' | 'tiff' | 'jxl' | 'raw' | 'unknown';
const RAW_EXT = /\.(dng|cr2|cr3|crw|nef|nrw|arw|sr2|srf|raf|rw2|orf|pef|ptx|srw|x3f|3fr|fff|iiq|erf|mef|mos|mrw|kdc|dcr|rwl|gpr)$/i;
export function sniff(b: Uint8Array, name: string): Kind {
  if (RAW_EXT.test(name)) return 'raw';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b[0] === 0x89 && text(b, 1, 3) === 'PNG') return 'png';
  if (text(b, 0, 4) === 'RIFF' && text(b, 8, 4) === 'WEBP') return 'webp';
  if (text(b, 0, 3) === 'GIF') return 'gif';
  if (text(b, 0, 2) === 'BM') return 'bmp';
  if ((b[0] === 0xff && b[1] === 0x0a) || text(b, 4, 4) === 'JXL ') return 'jxl';
  if (text(b, 4, 4) === 'ftyp') { const n = view(b).getUint32(0), t = text(b, 8, Math.min(n, 64) - 8); return /avi[fs]/.test(t) ? 'avif' : /crx /.test(t) ? 'raw' : 'heic'; }
  if (text(b, 0, 2) === 'II' || text(b, 0, 2) === 'MM') return 'tiff';
  if (text(b, 0, 8) === 'FUJIFILM' || text(b, 0, 4) === 'FOVb') return 'raw';
  return 'unknown';
}

const make = (data: Samples, width: number, height: number, channels: 3 | 4, p: ColorProfile, orientation = 1): SourceImage => {
  const n = curveSize(data);
  return { width, height, channels, data, toWorking: p.toWorking, curve: sampleCurve(n, (v, c) => p.curves[c](v)), orientation };
};
const LINEAR: ColorProfile = { name: 'Linear', toWorking: IDENTITY, curves: [(v) => v, (v) => v, (v) => v] };

/** Whether createImageBitmap really leaves pixel values alone when asked to. Checked once with a tagged test image. */
let rawBitmap: Promise<boolean> | null = null;
const honoursNone = () => (rawBitmap ??= (async () => {
  try {
    const png = await encodePNG(new Uint8Array([200, 40, 90]), 1, 1, writeICC('ProPhoto RGB'), null);
    const { data } = await pixels(new Blob([png], { type: 'image/png' }), 'none', 'srgb');
    return Math.abs(data[0] - 200) < 2 && Math.abs(data[1] - 40) < 2 && Math.abs(data[2] - 90) < 2;
  } catch { return false; }
})());
async function pixels(blob: Blob, conversion: ColorSpaceConversion, space: PredefinedColorSpace) {
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: conversion, premultiplyAlpha: 'none', imageOrientation: conversion === 'none' ? 'none' as ImageOrientation : 'from-image' });
  const { width, height } = bmp, ctx = new OffscreenCanvas(width, height).getContext('2d', { colorSpace: space, willReadFrequently: true })!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); // transparency is flattened onto white
  ctx.drawImage(bmp, 0, 0); bmp.close();
  return { data: ctx.getImageData(0, 0, width, height, { colorSpace: space }).data, width, height };
}

function profileOf(e: Pick<Embedded, 'icc' | 'nclx'>, notices: Notice[]): ColorProfile | null {
  if (e.icc) {
    try { return readICC(e.icc); } catch (x) { if (x instanceof UnsupportedProfile || x instanceof RangeError) { notices.push('lut-profile'); return null; } throw x; }
  }
  if (e.nclx) {
    const [prim, trc] = e.nclx;
    if (trc === 16 || trc === 18) { notices.push('hdr'); return null; }
    const base = spaceProfile(prim === 12 ? 'Display P3' : prim === 9 ? 'ITU-R BT.2020' : 'sRGB');
    if (trc === 8) return { ...LINEAR, toWorking: base.toWorking, name: `${base.name} linear` };
    if (prim === 9 && trc === 13) return { ...base, curves: spaceProfile('sRGB').curves };
    return base;
  }
  return spaceProfile('sRGB');
}

/** 8-bit formats the browser understands. Pixels stay in the file's own colour space when possible. */
async function viaBrowser(blob: Blob, e: Embedded, notices: Notice[], orientation: number): Promise<{ image: SourceImage; profile: string }> {
  const p = e.components === 4 ? (notices.push('cmyk'), null) : profileOf(e, notices);
  if (p && (await honoursNone())) {
    const r = await pixels(blob, 'none', 'srgb');
    // Some browsers rotate regardless of the option; the EXIF size tells which happened only for quarter turns, so ask for the rotated size too.
    const turned = orientation > 1 ? await autoRotates() : false;
    return { image: make(r.data, r.width, r.height, 4, p, turned ? 1 : orientation), profile: p.name };
  }
  const r = await pixels(blob, 'default', 'display-p3');
  return { image: make(r.data, r.width, r.height, 4, spaceProfile('Display P3')), profile: p?.name ?? 'Display P3' };
}
/** 2×1 JPEG-free probe is not possible without an encoder, so a canvas JPEG gets an orientation tag. */
let rotates: Promise<boolean> | null = null;
const autoRotates = () => (rotates ??= (async () => {
  const c = new OffscreenCanvas(16, 8);
  c.getContext('2d')!.fillRect(0, 0, 16, 8);
  const j = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg' })).arrayBuffer());
  const { tagJPEG } = await import('./containers'), { exifBlock } = await import('./exif');
  const t = tagJPEG(j, null, exifBlock({ image: new Map([[TAG.Orientation, { type: 3, value: [6] }]]), photo: new Map(), gps: new Map() }));
  const b = await createImageBitmap(new Blob([t], { type: 'image/jpeg' }), { imageOrientation: 'none' as ImageOrientation, colorSpaceConversion: 'none' });
  return b.width === 8;
})());

const orientationOf = (x: Exif | null) => { const v = x?.image.get(TAG.Orientation)?.value; return Array.isArray(v) && typeof v[0] === 'number' && v[0] >= 1 && v[0] <= 8 ? v[0] : 1; };

export async function decodeFile(file: Blob, name: string): Promise<Decoded> {
  const buf = await file.arrayBuffer(), b = new Uint8Array(buf);
  if (b.length < 16) throw new Error('unsupported');
  const kind = sniff(b, name), notices: Notice[] = [];
  const done = (image: SourceImage, bits: number, profile: string, exif: Exif | null, label: string, raw = false): Decoded => ({ image, exif, kind: label, bits, profile, raw, notices });
  const browser = async (e: Embedded, label: string, orient = true) => {
    const x = e.exif ? parseExif(e.exif) : null, r = await viaBrowser(file, e, notices, orient ? orientationOf(x) : 1);
    return done(r.image, 8, r.profile, x, label);
  };
  switch (kind) {
    case 'jpeg': return browser(readJPEG(b), 'JPEG');
    case 'webp': return browser(readWebP(b), 'WebP');
    case 'gif': case 'bmp': return browser({ icc: null, exif: null, nclx: null, components: 3 }, kind.toUpperCase());
    case 'png': {
      const i = await readPNGInfo(b), e: Embedded = { icc: i.icc, exif: i.exif, nclx: i.cicp ? [i.cicp[0], i.cicp[1], 0, 1] : null, components: 3 };
      if (i.depth === 16 && !i.interlaced && i.type !== 3) {
        let p = profileOf(e, notices);
        if (p && !i.icc && !i.cicp && !i.srgb && i.gamma > 0 && Math.abs(i.gamma - 0.45455) > 0.01) p = { ...p, name: `gamma ${(1 / i.gamma).toFixed(2)}`, curves: [0, 1, 2].map(() => (v: number) => Math.pow(v, 1 / i.gamma)) as ColorProfile['curves'] };
        if (p) { const x = i.exif ? parseExif(i.exif) : null; return done(make(await decodePNG16(i), i.width, i.height, 3, p, orientationOf(x)), 16, p.name, x, 'PNG'); }
      }
      if (i.depth === 16) notices.push('eight-bit');
      return browser(e, 'PNG');
    }
    case 'avif': {
      const e = readISO(b);
      if (e.depth > 8) {
        const p = profileOf(e, notices);
        if (p) {
          const { default: decode } = await import('@jsquash/avif/decode.js');
          const r = await decode(buf, { bitDepth: 16 });
          if (r) return done(make(r.data, r.width, r.height, 4, p), e.depth, p.name, e.exif ? parseExif(e.exif) : null, 'AVIF');
        }
        notices.push('eight-bit');
      }
      return browser(e, 'AVIF', false);
    }
    case 'heic': {
      const e = readISO(b), p = profileOf(e, notices) ?? spaceProfile('Display P3'), r = await decodeHEIC(b);
      return done(make(r.data, r.width, r.height, 4, p), 8, p.name, e.exif ? parseExif(e.exif) : null, 'HEIC');
    }
    case 'jxl': {
      const { default: decode } = await import('@jsquash/jxl/decode.js'), r = await decode(buf), p = spaceProfile('sRGB');
      return done(make(flatten(r.data), r.width, r.height, 4, p), 8, p.name, null, 'JPEG XL');
    }
    case 'raw': return decodeRAW(b, notices);
    case 'tiff': {
      try { return await decodeTIFF(buf, notices); } catch (x) {
        try { return await decodeRAW(new Uint8Array(await file.arrayBuffer()), notices); } catch { throw x; }
      }
    }
    default:
      try { return await decodeRAW(b, notices); } catch { throw new Error('unsupported'); }
  }
}
function flatten(d: Uint8ClampedArray): Uint8ClampedArray {
  for (let i = 0; i < d.length; i += 4) { const a = d[i + 3]; if (a < 255) for (let c = 0; c < 3; c++) d[i + c] = (d[i + c] * a + 255 * (255 - a)) / 255; }
  return d;
}

async function decodeHEIC(b: Uint8Array): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const factory = (await import('libheif-js/libheif-wasm/libheif-bundle.mjs')).default;
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const lib: any = await factory(), images = new lib.HeifDecoder().decode(b);
  if (!images?.length) throw new Error('unsupported');
  const img = images.find((i: { is_primary(): boolean }) => i.is_primary()) ?? images[0], width = img.get_width(), height = img.get_height();
  return new Promise((ok, bad) => img.display({ data: new Uint8ClampedArray(width * height * 4), width, height }, (r: { data: Uint8ClampedArray } | null) => (r ? ok({ data: r.data, width, height }) : bad(new Error('unsupported')))));
}

/** libraw-wasm always writes its default BT.709 curve (its `gamm` option has no effect), so it is undone here. */
const bt709: ColorProfile['curves'][0] = (v) => (v < 4.5 * 0.018053968510807 ? v / 4.5 : Math.pow((v + 0.09929682680944) / 1.09929682680944, 1 / 0.45));
const LIBRAW: ColorProfile = { name: 'ProPhoto RGB', toWorking: IDENTITY, curves: [bt709, bt709, bt709] };

async function decodeRAW(b: Uint8Array, _: Notice[]): Promise<Decoded> {
  const { default: LibRaw } = await import('libraw-wasm'), exifSource = b.slice(0, Math.min(b.length, 1 << 20)), raw = new LibRaw();
  try {
    await raw.open(b as Uint8Array<ArrayBuffer>, { useCameraWb: true, outputColor: 4, outputBps: 16, gamm: [0.45, 4.5], noAutoBright: true, userQual: 3, highlight: 0 });
    const meta = await raw.metadata(false), img = await raw.imageData();
    if (!img || img.colors < 3) throw new Error('unsupported');
    let exif = parseExif(exifSource);
    if (!exif?.image.size && meta) {
      const r = (v: number): [number, number] => (v < 1 && v > 0 ? [1, Math.round(1 / v)] : [Math.round(v * 100), 100]);
      exif = {
        image: new Map([[TAG.Make, { type: 2, value: meta.camera_make }], [TAG.Model, { type: 2, value: meta.camera_model }]]),
        photo: new Map([[TAG.Exposure, { type: 5, value: [r(meta.shutter)] }], [TAG.FNumber, { type: 5, value: [r(meta.aperture)] }], [TAG.ISO, { type: 3, value: [Math.round(meta.iso_speed)] }], [TAG.Focal, { type: 5, value: [r(meta.focal_len)] }]]),
        gps: new Map(),
      };
    }
    const d = img.data as unknown as Uint8Array | Uint16Array, data = d instanceof Uint16Array ? d : new Uint16Array(d.buffer, d.byteOffset, d.byteLength >> 1);
    return { image: make(data, img.width, img.height, img.colors === 4 ? 4 : 3, LIBRAW), exif, kind: 'RAW', bits: 16, profile: 'ProPhoto RGB linear', raw: true, notices: [] };
  } finally { raw.dispose(); }
}

async function decodeTIFF(buf: ArrayBuffer, notices: Notice[]): Promise<Decoded> {
  const UTIF = (await import('utif2')).default, ifds = UTIF.decode(buf), b = new Uint8Array(buf);
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const area = (i: any) => (i.t256?.[0] ?? 0) * (i.t257?.[0] ?? 0), pages: any[] = ifds.filter((i: any) => area(i) > 0);
  const page = pages.sort((x, y) => area(y) - area(x))[0];
  if (!page || ifds[0].t50706 || page.t262?.[0] === 32803 || page.t262?.[0] === 34892) throw new Error('raw-tiff');
  const exif = parseExif(b), icc = page.t34675 ? Uint8Array.from(page.t34675) : null, orientation = page.t274?.[0] ?? 1;
  const bits: number = page.t258?.[0] ?? 1, n: number = page.t277?.[0] ?? 1, photo: number = page.t262?.[0] ?? 2;
  const p = profileOf({ icc, nclx: null }, notices);
  const store = (data: Uint8Array | Uint16Array | Float32Array, w: number, h: number, samples: number, float: boolean) => {
    // Untagged floating-point files are scene-linear by convention.
    const q = float && !icc ? { ...LINEAR, toWorking: spaceProfile('sRGB').toWorking, name: 'Linear sRGB' } : (p ?? spaceProfile('sRGB'));
    const linear = float && [0.1, 0.5, 0.9].every((v) => Math.abs(q.curves[0](v) - v) < 1e-4);
    const out = samples === 3 ? data : new (data.constructor as Uint16ArrayConstructor)(w * h * 3);
    if (samples !== 3) for (let i = 0, o = 0; i < w * h; i++, o += 3) for (let c = 0; c < 3; c++) out[o + c] = data[i * samples + (samples < 3 ? 0 : c)];
    const image = make(out as Samples, w, h, 3, q, orientation);
    if (linear) image.curve = null;
    return { image, exif, kind: 'TIFF', bits, profile: q.name, raw: false, notices };
  };
  const plain = await decodePlainTIFF(b);
  if (plain) return store(plain.data, plain.width, plain.height, plain.samples, plain.float);
  if (page.t317?.[0] === 3 || (bits === 32 && page.t317?.[0] === 2)) throw new Error('unsupported');
  UTIF.decodeImage(buf, page);
  const w: number = page.width, h: number = page.height;
  if (((photo === 2 && n >= 3) || photo === 1) && page.t284?.[0] !== 2 && (bits === 16 || bits === 8) && page.t339?.[0] !== 3) {
    const raw: Uint8Array = page.data, count = w * h * n; // 16-bit samples are already little-endian here
    if (raw.length >= (count * bits) / 8) {
      const dv = view(raw);
      return store(bits === 8 ? raw.slice(0, count) : Uint16Array.from({ length: count }, (_, i) => dv.getUint16(i * 2, true)), w, h, n, false);
    }
  }
  if (bits > 8) notices.push('eight-bit');
  if (photo === 5) notices.push('cmyk');
  const rgba = UTIF.toRGBA8(page), q = photo === 5 ? spaceProfile('sRGB') : (p ?? spaceProfile('sRGB'));
  return { image: make(flatten(new Uint8ClampedArray(rgba.buffer as ArrayBuffer)), w, h, 4, q, orientation), exif, kind: 'TIFF', bits, profile: q.name, raw: false, notices };
}
