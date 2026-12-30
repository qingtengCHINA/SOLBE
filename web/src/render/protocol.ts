import type { ExifSummary } from '../codec/exif';
import type { Notice } from '../codec/decode';
import type { ExportOptions } from '../codec/formats';
import type { Recipe } from '../engine/params';
import type { Region } from './pipeline';

export interface PhotoInfo { name: string; size: number; width: number; height: number; kind: string; bits: number; profile: string; raw: boolean; notices: Notice[]; exif: ExifSummary | null }
export interface Calls {
  init: { in: { base: string }; out: { wideGamut: boolean; precision: 32 | 16; maxTexture: number } };
  open: { in: { file: Blob; name: string }; out: PhotoInfo };
  close: { in: null; out: null };
  preview: { in: { recipe: Recipe; longEdge: number; thumb?: boolean }; out: { bitmap: ImageBitmap; bins: Uint32Array; frame: { width: number; height: number } } };
  region: { in: { recipe: Recipe; rect: Region }; out: ImageBitmap };
  export: { in: { recipe: Recipe; options: ExportOptions }; out: { blob: Blob; width: number; height: number } };
  cancel: { in: null; out: null };
}
export type CallName = keyof Calls;
export interface Request { id: number; name: CallName; data: unknown }
export type Response = { id: number; ok: true; data: unknown } | { id: number; ok: false; error: string } | { id: number; progress: number; stage: 'render' | 'encode' };
