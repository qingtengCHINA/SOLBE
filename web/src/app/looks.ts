/** Starting points built only from the engine's own parameters. */
import type { L } from '../i18n';

export interface Look { id: string; name: L; hint: L; film: string; print?: string; scan?: boolean; model?: 'hs1800' | 'sp3000' | 'flextight_x5' | 'drum'; set?: Record<string, unknown> }
export const LOOKS: Look[] = [
  { id: 'portrait', name: ['柔和人像', 'Soft portrait'], hint: ['细腻肤色，低反差', 'Gentle skin, low contrast'], film: 'kodak_portra_400', print: 'kodak_portra_endura', set: { 'camera.ev': 0.5 } },
  { id: 'air', name: ['清透日常', 'Airy daylight'], hint: ['过曝一档，明亮轻盈', 'One stop over, bright and light'], film: 'fujifilm_pro_400h', scan: true, model: 'sp3000', set: { 'camera.ev': 1 } },
  { id: 'gold', name: ['暖阳旧照', 'Golden snapshot'], hint: ['暖黄、颗粒明显', 'Warm with visible grain'], film: 'kodak_gold_200', print: 'kodak_ektacolor_edge', set: { 'grain.particleArea': 0.35 } },
  { id: 'cinema', name: ['电影白昼', 'Cinema day'], hint: ['电影负片印到放映拷贝', 'Motion picture negative on release print'], film: 'kodak_vision3_250d', print: 'kodak_2383' },
  { id: 'night', name: ['霓虹夜色', 'Neon night'], hint: ['灯光带红晕与柔光', 'Lights with halation and mist'], film: 'kodak_vision3_500t', print: 'kodak_2383', set: { 'halation.boostEV': 1.5, 'halation.amount': 1.4, 'camera.diffusion.active': true, 'camera.diffusion.family': 'black_pro_mist', 'camera.diffusion.strength': 0.4 } },
  { id: 'vivid', name: ['浓郁风光', 'Vivid landscape'], hint: ['反转片，高饱和', 'Slide film, saturated'], film: 'fujifilm_velvia_100', scan: true, model: 'drum' },
  { id: 'chrome', name: ['沉稳反转', 'Classic chrome'], hint: ['厚重暗部，红色突出', 'Deep shadows, strong reds'], film: 'kodak_kodachrome_64', scan: true, model: 'flextight_x5' },
  { id: 'lab', name: ['冲扫店', 'Corner lab'], hint: ['日光负片加机扫锐化', 'Consumer negative, lab scan'], film: 'fujifilm_c200', scan: true, model: 'sp3000' },
];
