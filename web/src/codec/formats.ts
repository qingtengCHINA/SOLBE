/** Export format catalogue shared by the UI and the encoder. */
import type { OutputSpace } from '../engine/params';

export type FormatId = 'jpeg' | 'png' | 'tiff' | 'webp' | 'avif' | 'jxl' | 'exr' | 'bmp';
export type Depth = 8 | 10 | 12 | 16 | 32;
export interface Format { id: FormatId; label: string; ext: string; mime: string; depths: Depth[]; lossless: 'always' | 'optional' | 'never'; quality: boolean; spaces: OutputSpace[]; metadata: boolean }
const ALL: OutputSpace[] = ['sRGB', 'Display P3', 'ITU-R BT.2020', 'ProPhoto RGB'];
export const FORMATS: Format[] = [
  { id: 'tiff', label: 'TIFF', ext: 'tif', mime: 'image/tiff', depths: [16, 8, 32], lossless: 'always', quality: false, spaces: ALL, metadata: true },
  { id: 'png', label: 'PNG', ext: 'png', mime: 'image/png', depths: [16, 8], lossless: 'always', quality: false, spaces: ALL, metadata: true },
  { id: 'jpeg', label: 'JPEG', ext: 'jpg', mime: 'image/jpeg', depths: [8], lossless: 'never', quality: true, spaces: ALL, metadata: true },
  { id: 'webp', label: 'WebP', ext: 'webp', mime: 'image/webp', depths: [8], lossless: 'optional', quality: true, spaces: ALL, metadata: true },
  { id: 'avif', label: 'AVIF', ext: 'avif', mime: 'image/avif', depths: [10, 12, 8], lossless: 'optional', quality: true, spaces: ['sRGB', 'Display P3', 'ITU-R BT.2020'], metadata: false },
  { id: 'jxl', label: 'JPEG XL', ext: 'jxl', mime: 'image/jxl', depths: [8], lossless: 'optional', quality: true, spaces: ['sRGB'], metadata: true },
  { id: 'exr', label: 'OpenEXR', ext: 'exr', mime: 'image/x-exr', depths: [16, 32], lossless: 'always', quality: false, spaces: ['ACEScg', 'sRGB', 'Display P3', 'ITU-R BT.2020', 'ProPhoto RGB'], metadata: false },
  { id: 'bmp', label: 'BMP', ext: 'bmp', mime: 'image/bmp', depths: [8], lossless: 'always', quality: false, spaces: ['sRGB'], metadata: false },
];
export const format = (id: FormatId) => FORMATS.find((f) => f.id === id)!;
export interface ExportOptions { format: FormatId; depth: Depth; lossless: boolean; quality: number; space: OutputSpace; longEdge: number | null; keepExif: boolean; keepGps: boolean }
export const defaultExport = (id: FormatId): ExportOptions => {
  const f = format(id);
  return { format: id, depth: f.depths[0], lossless: f.lossless !== 'never', quality: 94, space: f.spaces.includes('Display P3') && id !== 'exr' ? 'Display P3' : f.spaces[0], longEdge: null, keepExif: true, keepGps: false };
};
export const isLossless = (o: ExportOptions) => format(o.format).lossless === 'always' || (format(o.format).lossless === 'optional' && o.lossless);
/** Pixels are rendered straight to the file's own sample type, so lossless formats store exactly what was computed. */
export const sampleFormat = (o: ExportOptions): 'u8' | 'u16' | 'f32' => (o.format === 'exr' || o.depth === 32 ? 'f32' : o.depth === 8 ? 'u8' : 'u16');
export const isLinear = (o: ExportOptions) => o.format === 'exr' || o.depth === 32;
export const ACCEPT = '.jpg,.jpeg,.png,.webp,.avif,.gif,.bmp,.heic,.heif,.tif,.tiff,.jxl,.dng,.cr2,.cr3,.crw,.nef,.nrw,.arw,.sr2,.srf,.raf,.rw2,.orf,.pef,.ptx,.srw,.x3f,.3fr,.fff,.iiq,.erf,.mef,.mos,.mrw,.kdc,.dcr,.rwl,.gpr,image/*';
