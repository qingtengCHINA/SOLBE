/** Converts between positions on the framed picture (0–1) and on the upright, uncropped photo (0–1), where the focus point is stored. */
import type { Recipe } from '../engine/params';
import { geometry } from '../render/source';

interface Size { width: number; height: number }
const round = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1e4) / 1e4;
export function toUpright(p: Size, frame: Recipe['frame'], u: number, v: number): [number, number] {
  const { width, height, map: m } = geometry(p.width, p.height, 1, frame), x = u * (width - 1), y = v * (height - 1);
  return [round((m[0] * x + m[1] * y + m[4]) / (p.width - 1)), round((m[2] * x + m[3] * y + m[5]) / (p.height - 1))];
}
/** May fall outside 0–1 when the point has been cropped away. */
export function fromUpright(p: Size, frame: Recipe['frame'], x: number, y: number): [number, number] {
  const { width, height, map: m } = geometry(p.width, p.height, 1, frame), a = x * (p.width - 1) - m[4], b = y * (p.height - 1) - m[5];
  return [(m[0] * a + m[2] * b) / (width - 1), (m[1] * a + m[3] * b) / (height - 1)]; // the matrix is orthogonal
}
