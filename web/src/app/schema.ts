/** Every adjustable parameter, described as data. The panel, resets, "modified" marks and recipe validation all read this. */
import type { L } from '../i18n';
import type { ProfileInfo } from '../engine/data';
import type { Recipe } from '../engine/params';

export type Tab = 'photo' | 'lens' | 'film' | 'effects' | 'print' | 'scan';
/** 0 basic, 1 advanced, 2 expert */
export type Level = 0 | 1 | 2;
export interface Ctx { r: Recipe; film: ProfileInfo; raw: boolean }
interface Base { level?: Level; when?: (c: Ctx) => boolean }
export interface SliderSpec extends Base { kind: 'slider'; path: string; label: L; min: number; max: number; step: number; unit?: string; signed?: boolean }
export interface ToggleSpec extends Base { kind: 'toggle'; path: string; label: L }
export interface SelectSpec extends Base { kind: 'select'; path: string; label: L; options: [value: string | number, label: L][]; wide?: boolean }
export interface PadSpec extends Base { kind: 'pad'; label: L; x: { path: string; label: L; min: number; max: number }; y: { path: string; label: L; min: number; max: number }; center: number; cubic?: boolean }
export interface CustomSpec extends Base { kind: 'temperature' | 'paper' | 'curve' | 'frame' | 'scanMode' | 'focus' | 'note'; paths?: string[]; text?: L }
export type Control = SliderSpec | ToggleSpec | SelectSpec | PadSpec | CustomSpec;
export interface Section extends Base { id: string; title: L; /** switch shown in the header */ toggle?: string; closed?: boolean; items: Control[] }

const S = (path: string, label: L, min: number, max: number, step: number, o: Partial<SliderSpec> = {}): SliderSpec => ({ kind: 'slider', path, label, min, max, step, ...o });
const T = (path: string, label: L, o: Partial<ToggleSpec> = {}): ToggleSpec => ({ kind: 'toggle', path, label, ...o });
const O = (path: string, label: L, options: SelectSpec['options'], o: Partial<SelectSpec> = {}): SelectSpec => ({ kind: 'select', path, label, options, ...o });
const same = (s: string): L => [s, s];
const rgb = (path: string, label: L, min: number, max: number, step: number, o: Partial<SliderSpec> = {}) =>
  (['R', 'G', 'B'] as const).map((c, i) => S(`${path}.${i}`, [`${label[0]} ${c}`, `${label[1]} ${c}`], min, max, step, o));
const knee = (path: string, o: Partial<SliderSpec>, max0 = 0.95) => [
  S(`${path}.0`, ['起始阈值', 'Threshold'], 0, max0, 0.01, o), S(`${path}.1`, ['极限', 'Limit'], 0.5, 2, 0.01, o), S(`${path}.2`, ['曲线强度', 'Power'], 1, 12, 0.1, o),
];
const diffusion = (base: string): Control[] => {
  const on = (c: Ctx) => (base === 'camera' ? c.r.camera : c.r.enlarger).diffusion.active;
  const p = `${base}.diffusion.`;
  return [
    O(`${p}family`, ['滤镜类型', 'Filter'], [['glimmerglass', same('Glimmerglass')], ['black_pro_mist', same('Black Pro-Mist')], ['pro_mist', same('Pro-Mist')], ['cinebloom', same('CineBloom')]], { when: on, wide: true }),
    S(`${p}strength`, ['强度', 'Strength'], 0, 2, 0.01, { when: on }),
    S(`${p}scale`, ['扩散范围', 'Spread'], 0.2, 3, 0.01, { when: on, level: 1 }),
    S(`${p}warmth`, ['光晕冷暖', 'Glow warmth'], -1.5, 1.5, 0.01, { when: on, signed: true, level: 1 }),
    ...(['core', 'halo', 'bloom'] as const).flatMap((k, i) => {
      const n: L = ([['核心', 'Core'], ['光环', 'Halo'], ['弥漫', 'Bloom']] as L[])[i];
      return [S(`${p}${k}Intensity`, [`${n[0]}强度`, `${n[1]} intensity`], 0.1, 3, 0.01, { when: on, level: 2 }), S(`${p}${k}Size`, [`${n[0]}大小`, `${n[1]} size`], 0.1, 3, 0.01, { when: on, level: 2 })];
    }),
  ];
};

const film = (c: Ctx) => !c.r.bypass;
const printing = (c: Ctx) => !c.r.bypass && !c.r.scanFilm;
const scanning = (c: Ctx) => !c.r.bypass && c.r.scanFilm;
const negative = (c: Ctx) => c.film.type === 'negative';
export const GAMUTS: [string, L][] = [['off', ['关闭', 'Off']], ['oklch', same('OKLCH')], ['oklrab', same('OKLrab')], ['jzazbz', same('Jzazbz')], ['cam16ucs', same('CAM16-UCS')], ['aces_rgc', same('ACES RGC')]];
export const METERING: [string, L][] = [
  ['center_weighted', ['中央重点', 'Center']], ['matrix', ['矩阵', 'Matrix']], ['multi_zone', ['多区', 'Multi-zone']], ['average', ['平均', 'Average']],
  ['median', ['中位数', 'Median']], ['partial', ['局部', 'Partial']], ['highlight_weighted', ['高光优先', 'Highlight']],
];
export const LIGHTS: [string, L][] = [
  ['TH-KG3', ['卤钨灯 + 隔热玻璃', 'Tungsten halogen + KG3']], ['TH-KG3-L', ['卤钨灯 + 隔热玻璃 + 镜头', 'TH-KG3 through lens']], ['T', ['钨丝灯 3200 K', 'Tungsten']], ['K75P', ['放映氙灯 K75P', 'Projector K75P']],
  ['A', ['标准光源 A', 'Illuminant A']], ['D50', same('D50')], ['D55', same('D55')], ['D65', same('D65')], ['D75', same('D75')], ['E', ['等能光 E', 'Equal energy E']],
];

export const TABS: { key: Tab; label: L }[] = [
  { key: 'photo', label: ['原片', 'Photo'] }, { key: 'lens', label: ['镜头', 'Lens'] }, { key: 'film', label: ['胶片', 'Film'] }, { key: 'effects', label: ['效果', 'Effects'] }, { key: 'print', label: ['印相', 'Print'] }, { key: 'scan', label: ['扫描', 'Scan'] },
];

export const SECTIONS: Record<Tab, Section[]> = {
  photo: [
    { id: 'light', title: ['光线与色彩', 'Light & colour'], items: [
      S('basic.exposure', ['曝光', 'Exposure'], -4, 4, 0.05, { unit: 'EV', signed: true }),
      { kind: 'temperature', paths: ['basic.temperature'] },
      S('basic.tint', ['色调', 'Tint'], -150, 150, 1, { signed: true }),
      S('basic.saturation', ['饱和度', 'Saturation'], 0, 2, 0.01),
      S('basic.vibrance', ['自然饱和度', 'Vibrance'], -1, 1, 0.01, { signed: true }),
    ] },
    { id: 'frame', title: ['构图', 'Framing'], items: [{ kind: 'frame', paths: ['frame.aspect', 'frame.rotate', 'frame.flip'] }] },
    { id: 'meter', title: ['自动测光', 'Auto exposure'], toggle: 'camera.autoExposure', level: 1, when: film, items: [
      O('camera.metering', ['测光方式', 'Metering'], METERING, { when: (c) => c.r.camera.autoExposure, wide: true }),
    ] },
    { id: 'ingamut', title: ['输入色域压缩', 'Input gamut compression'], toggle: 'inputGamut.active', level: 2, closed: true, when: film, items: [
      O('inputGamut.algorithm', ['算法', 'Algorithm'], [['xy', same('xy')], ['oklch', same('OKLCH')]], { when: (c) => c.r.inputGamut.active }),
      ...knee('inputGamut.knee', { when: (c) => c.r.inputGamut.active }),
    ] },
  ],
  lens: [
    { id: 'lensblur', title: ['镜头虚化', 'Lens blur'], toggle: 'lens.on', items: ([
      { kind: 'focus', paths: ['lens.focusX', 'lens.focusY'] },
      O('lens.model', ['镜头', 'Lens'], [['hc50ii', same('HC 3.5/50 II')], ['hc80', same('HC 2.8/80')], ['hc150', same('HC 3.2/150')]], { wide: true }),
      S('lens.aperture', ['等效光圈 f/', 'Equivalent aperture f/'], 1.7, 16, 0.1),
      S('lens.amount', ['虚化强度', 'Blur amount'], 0.2, 6, 0.05, { unit: '×' }),
      S('lens.lights', ['高光光斑', 'Highlight discs'], 0, 1, 0.01, { level: 1 }),
      S('lens.vignette', ['镜头暗角', 'Lens vignetting'], 0, 1, 0.01, { level: 1 }),
    ] as Control[]).map((i) => ({ ...i, when: (c: Ctx) => c.r.lens.on })) },
    { id: 'lensabout', title: ['镜头虚化', 'Lens blur'], when: (c) => !c.r.lens.on, items: [{ kind: 'note', text: ['打开后，SOLBE 会估计画面的远近，再按哈苏 HC 镜头的专利光学结构重新虚化前景与背景。首次使用需载入约 34 MB 的深度模型，照片仍只在本机处理。', 'SOLBE estimates how far things are, then blurs foreground and background with spots traced through Hasselblad HC lens designs from their patents. First use loads about 34 MB for the depth model. Photos still stay on this device.'] }] },
  ],
  film: [
    { id: 'develop', title: ['曝光与冲洗', 'Exposure & development'], when: film, items: [
      { kind: 'curve' },
      S('camera.ev', ['胶片曝光', 'Film exposure'], -5, 5, 0.05, { unit: 'EV', signed: true }),
      S('curve.gamma', ['胶片反差', 'Film contrast'], 0.4, 2, 0.01),
    ] },
    { id: 'path', title: ['成像方式', 'Output path'], when: film, items: [{ kind: 'scanMode', paths: ['scanFilm'] }] },
    { id: 'format', title: ['画幅与镜头', 'Format & lens'], when: film, items: [
      O('camera.formatMM', ['胶片画幅', 'Film format'], [[8, same('8')], [16, same('16')], [35, same('35')], [60, same('6×6')], [120, same('4×5')]]),
      S('camera.lensBlurUM', ['镜头柔化', 'Lens softness'], 0, 30, 0.1, { unit: 'µm', level: 1 }),
    ] },
    { id: 'bandpass', title: ['紫外 / 红外滤镜', 'UV / IR filters'], level: 2, closed: true, when: film, items: [
      S('camera.uv.0', ['紫外截止', 'UV cut'], 0, 1, 0.01), S('camera.uv.1', ['紫外波长', 'UV wavelength'], 380, 450, 1, { unit: 'nm' }), S('camera.uv.2', ['紫外过渡', 'UV slope'], 1, 30, 0.5, { unit: 'nm' }),
      S('camera.ir.0', ['红外截止', 'IR cut'], 0, 1, 0.01), S('camera.ir.1', ['红外波长', 'IR wavelength'], 620, 750, 1, { unit: 'nm' }), S('camera.ir.2', ['红外过渡', 'IR slope'], 1, 40, 0.5, { unit: 'nm' }),
    ] },
    { id: 'spectral', title: ['光谱重建', 'Spectral reconstruction'], level: 2, closed: true, when: film, items: [
      O('spectral.method', ['方法', 'Method'], [['hanatos2025', same('Hanatos 2025')], ['mallett2019', same('Mallett 2019')]]),
      T('spectral.window', ['胶片感光窗口', 'Sensitivity window'], { when: (c) => c.r.spectral.method === 'hanatos2025' }),
      T('spectral.surface', ['曲面修正', 'Surface correction'], { when: (c) => c.r.spectral.method === 'hanatos2025' }),
      S('spectral.blur', ['光谱平滑', 'Spectral smoothing'], 0, 10, 0.1, { when: (c) => c.r.spectral.method === 'hanatos2025' }),
    ] },
  ],
  effects: [
    { id: 'grain', title: ['颗粒', 'Grain'], toggle: 'grain.active', when: film, items: [
      S('grain.particleArea', ['颗粒大小', 'Grain size'], 0.01, 2, 0.01, { unit: 'µm²', when: (c) => c.r.grain.active }),
      T('grain.sublayers', ['分层乳剂', 'Emulsion sublayers'], { level: 1, when: (c) => c.r.grain.active }),
    ] },
    { id: 'halation', title: ['红晕与散射', 'Halation & scatter'], toggle: 'halation.active', when: film, items: [
      S('halation.amount', ['红晕', 'Halation'], 0, 3, 0.01), S('halation.scale', ['红晕范围', 'Halation spread'], 0.1, 3, 0.01, { level: 1 }),
      S('halation.boostEV', ['高光增强', 'Highlight boost'], 0, 4, 0.05, { unit: 'EV' }),
      S('halation.boostRange', ['增强过渡', 'Boost range'], 0.05, 1, 0.01, { level: 1 }), S('halation.protectEV', ['保护区间', 'Protected range'], 1, 8, 0.1, { unit: 'EV', level: 1 }),
      S('halation.scatterAmount', ['乳剂散射', 'Emulsion scatter'], 0, 1, 0.01, { level: 1 }), S('halation.scatterScale', ['散射范围', 'Scatter spread'], 0.1, 3, 0.01, { level: 1 }),
      ...rgb('halation.strength', ['红晕强度', 'Strength'], 0, 0.5, 0.001, { level: 2 }), ...rgb('halation.sigmaUM', ['红晕半径', 'Radius'], 0, 200, 1, { level: 2, unit: 'µm' }),
      ...rgb('halation.coreUM', ['散射核心', 'Scatter core'], 0, 20, 0.1, { level: 2, unit: 'µm' }), ...rgb('halation.tailUM', ['散射尾部', 'Scatter tail'], 0, 40, 0.1, { level: 2, unit: 'µm' }), ...rgb('halation.tailWeight', ['尾部比例', 'Tail weight'], 0, 1, 0.01, { level: 2 }),
      S('halation.bounces', ['反射次数', 'Bounces'], 1, 6, 1, { level: 2 }), S('halation.decay', ['反射衰减', 'Bounce decay'], 0.1, 0.9, 0.01, { level: 2 }), T('halation.renormalize', ['能量守恒', 'Conserve energy'], { level: 2 }),
    ].map((i) => ({ ...i, when: (c: Ctx) => c.r.halation.active })) },
    { id: 'mist', title: ['柔光滤镜', 'Diffusion filter'], toggle: 'camera.diffusion.active', when: film, items: diffusion('camera') },
    { id: 'couplers', title: ['DIR 成色剂', 'DIR couplers'], toggle: 'couplers.active', level: 1, when: film, items: [
      S('couplers.amount', ['总强度', 'Amount'], 0, 2, 0.01), S('couplers.inter', ['层间（色彩）', 'Inter-layer (colour)'], 0, 2, 0.01), S('couplers.same', ['层内（反差）', 'Same-layer (contrast)'], 0, 2, 0.01),
      S('couplers.sizeUM', ['边缘扩散', 'Diffusion'], 0, 100, 1, { unit: 'µm' }), S('couplers.tailUM', ['长程扩散', 'Tail diffusion'], 0, 500, 1, { unit: 'µm', level: 2 }), S('couplers.tailWeight', ['长程比例', 'Tail weight'], 0, 0.5, 0.01, { level: 2 }),
      ...rgb('couplers.gammaSame', ['层内系数', 'Same gamma'], 0, 1, 0.001, { level: 2 }),
      ...(['R', 'G', 'B'] as const).flatMap((c) => { const to = 'RGB'.replace(c, ''); return [0, 1].map((k) => S(`couplers.gamma${c}.${k}`, same(`${c} → ${to[k]}`), 0, 1, 0.001, { level: 2 })); }),
    ].map((i) => ({ ...i, when: (c: Ctx) => c.r.couplers.active })) },
  ],
  print: [
    { id: 'off', title: ['印相', 'Print'], when: (c) => !printing(c), items: [{ kind: 'note', text: ['当前直接输出胶片扫描，不经过相纸。想要相纸的反差与色彩，请到「胶片 › 成像方式」选择「印到相纸」。', 'This picture is a direct film scan and never reaches paper. For paper contrast and colour, choose “Print on paper” under Film › Output path.'] }] },
    { id: 'paper', title: ['相纸', 'Paper'], when: printing, items: [{ kind: 'paper' }] },
    { id: 'enlarger', title: ['放大机', 'Enlarger'], when: printing, items: [
      S('enlarger.exposure', ['印相曝光', 'Print exposure'], 0.1, 4, 0.01, { unit: '×' }),
      { kind: 'pad', label: ['校色', 'Colour balance'], x: { path: 'enlarger.shiftY', label: ['黄', 'Yellow'], min: -100, max: 100 }, y: { path: 'enlarger.shiftM', label: ['品红', 'Magenta'], min: -100, max: 100 }, center: 0, cubic: true },
      O('enlarger.illuminant', ['光源', 'Light source'], LIGHTS, { level: 1, wide: true }),
      T('enlarger.databaseFilters', ['使用实测中性滤镜', 'Measured neutral filters'], { level: 1 }),
      ...([['neutralC', ['青滤镜', 'Cyan']], ['neutralM', ['品红滤镜', 'Magenta']], ['neutralY', ['黄滤镜', 'Yellow']]] as [string, L][]).map(([k, l]) => S(`enlarger.${k}`, l, 0, 150, 0.5, { unit: 'CC', level: 1, when: (c) => !c.r.enlarger.databaseFilters })),
      T('enlarger.compensate', ['曝光自动补偿', 'Compensate film exposure'], { level: 2 }), T('enlarger.normalize', ['中灰归一', 'Normalise mid-grey'], { level: 2 }),
      S('enlarger.lensBlurUM', ['放大镜头柔化', 'Enlarger lens blur'], 0, 30, 0.1, { unit: 'µm', level: 2 }), S('enlarger.paperBlurUM', ['相纸柔化', 'Paper blur'], 0, 30, 0.1, { unit: 'µm', level: 2 }),
    ] },
    { id: 'papercurve', title: ['相纸曲线', 'Paper curve'], toggle: 'paper.morph', level: 1, when: printing, items: ([
      S('paper.gamma', ['相纸反差', 'Paper contrast'], 0.4, 2, 0.01),
      { kind: 'pad', label: ['亮部 / 暗部反差', 'Highlight / shadow contrast'], x: { path: 'paper.fast', label: ['快层', 'Fast'], min: 0.4, max: 2 }, y: { path: 'paper.slow', label: ['慢层', 'Slow'], min: 0.4, max: 2 }, center: 1 },
      S('paper.red', ['红层反差', 'Red contrast'], 0.4, 2, 0.01, { level: 2 }), S('paper.green', ['绿层反差', 'Green contrast'], 0.4, 2, 0.01, { level: 2 }), S('paper.blue', ['蓝层反差', 'Blue contrast'], 0.4, 2, 0.01, { level: 2 }),
      S('paper.exhaustion', ['显影液衰竭', 'Developer exhaustion'], 0, 1, 0.01, { level: 2 }),
    ] as Control[]).map((i) => ({ ...i, when: (c: Ctx) => c.r.paper.morph })) },
    { id: 'preflash', title: ['预闪光', 'Preflash'], level: 1, closed: true, when: printing, items: [
      S('enlarger.preflash', ['预闪强度', 'Preflash'], 0, 0.5, 0.005), S('enlarger.preflashY', ['黄偏移', 'Yellow shift'], -100, 100, 1, { signed: true, level: 2 }), S('enlarger.preflashM', ['品红偏移', 'Magenta shift'], -100, 100, 1, { signed: true, level: 2 }),
    ] },
    { id: 'printmist', title: ['放大机柔光', 'Enlarger diffusion'], toggle: 'enlarger.diffusion.active', level: 1, when: printing, items: diffusion('enlarger') },
    { id: 'glare', title: ['相纸眩光', 'Paper glare'], toggle: 'paper.glare', level: 1, when: printing, items: [
      S('paper.glarePercent', ['眩光比例', 'Amount'], 0, 0.3, 0.001), S('paper.glareRoughness', ['表面粗糙度', 'Roughness'], 0, 2, 0.01, { level: 2 }), S('paper.glareBlur', ['柔化', 'Blur'], 0, 3, 0.05, { level: 2 }),
    ].map((i) => ({ ...i, when: (c: Ctx) => c.r.paper.glare })) },
  ],
  scan: [
    { id: 'scanner', title: ['扫描仪', 'Scanner'], when: film, items: [
      O('scanner.model', ['机型', 'Model'], [['hs1800', same('Noritsu HS-1800')], ['sp3000', same('Fujifilm SP-3000')], ['flextight_x5', same('Flextight X5')], ['drum', ['滚筒扫描仪', 'Drum scanner']]], { wide: true, when: scanning }),
      S('scanner.contrast', ['扫描反差', 'Scan contrast'], 0, 3, 0.01, { when: (c) => scanning(c) && negative(c) }),
      T('scanner.whiteOn', ['自动白点', 'White level']), S('scanner.white', ['白点', 'White'], 0.8, 1.05, 0.005, { when: (c) => c.r.scanner.whiteOn }),
      T('scanner.blackOn', ['自动黑点', 'Black level']), S('scanner.black', ['黑点', 'Black'], 0, 0.15, 0.001, { when: (c) => c.r.scanner.blackOn }),
      S('scanner.lensBlurUM', ['扫描镜头柔化', 'Scanner lens blur'], 0, 20, 0.05, { unit: 'µm', level: 1 }),
    ] },
    { id: 'nr', title: ['色彩降噪', 'Chroma noise reduction'], toggle: 'scanner.nrOn', level: 1, when: film, items: [
      S('scanner.nrAmount', ['强度', 'Amount'], 0, 1, 0.01), S('scanner.nrSigmaUM', ['半径', 'Radius'], 1, 40, 0.5, { unit: 'µm' }),
    ].map((i) => ({ ...i, when: (c: Ctx) => c.r.scanner.nrOn })) },
    { id: 'usm', title: ['锐化', 'Sharpening'], toggle: 'scanner.usmOn', when: film, items: [
      S('scanner.usmAmount', ['强度', 'Amount'], 0, 2, 0.01), S('scanner.usmSigmaUM', ['半径', 'Radius'], 0.5, 20, 0.1, { unit: 'µm' }),
    ].map((i) => ({ ...i, when: (c: Ctx) => c.r.scanner.usmOn })) },
    { id: 'outgamut', title: ['输出色域压缩', 'Output gamut compression'], level: 2, when: film, items: [
      O('output.gamut', ['算法', 'Algorithm'], GAMUTS, { wide: true }), ...knee('output.knee', { when: (c) => c.r.output.gamut !== 'off' }),
      T('output.lightness', ['明度压缩', 'Compress lightness'], { when: (c) => !['off', 'aces_rgc'].includes(c.r.output.gamut) }),
      ...knee('output.lightnessKnee', { when: (c) => c.r.output.lightness && !['off', 'aces_rgc'].includes(c.r.output.gamut) }),
    ] },
    { id: 'precision', title: ['计算精度', 'Precision'], level: 2, when: film, items: [
      O('lutSteps', ['光谱查找表', 'Spectral table'], [[17, ['快速 17³', 'Fast 17³']], [33, ['标准 33³', 'Standard 33³']], [49, ['精细 49³', 'Fine 49³']]]),
    ] },
  ],
};

/* eslint-disable @typescript-eslint/no-explicit-any */
export const getPath = (o: any, path: string): any => path.split('.').reduce((v, k) => v?.[k], o);
/** Copy-on-write assignment. */
export function setPath<R>(o: R, path: string, value: unknown): R {
  const [k, ...rest] = path.split('.'), c: any = Array.isArray(o) ? [...o] : { ...o };
  c[k] = rest.length ? setPath(c[k], rest.join('.'), value) : value;
  return c;
}
export const pathsOf = (c: Control): string[] => ('path' in c ? [c.path] : c.kind === 'pad' ? [c.x.path, c.y.path] : c.paths ?? []);
export const sectionPaths = (s: Section) => [...(s.toggle ? [s.toggle] : []), ...s.items.flatMap(pathsOf)];
export const equal = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-9 : a === b);
export const changed = (r: Recipe, d: Recipe, paths: string[]) => paths.some((p) => !equal(getPath(r, p), getPath(d, p)));

const LIMITS = new Map<string, (v: any) => any>();
for (const s of Object.values(SECTIONS).flat()) for (const c of s.items) {
  const clamp = (min: number, max: number) => (v: number) => Math.min(max, Math.max(min, v));
  if (c.kind === 'slider') LIMITS.set(c.path, clamp(c.min, c.max));
  if (c.kind === 'pad') for (const a of [c.x, c.y]) LIMITS.set(a.path, clamp(a.min, a.max));
  if (c.kind === 'select') LIMITS.set(c.path, (v) => (c.options.some(([o]) => o === v) ? v : undefined));
}
LIMITS.set('basic.temperature', (v) => Math.min(12000, Math.max(2000, v)));
for (const p of ['lens.focusX', 'lens.focusY']) LIMITS.set(p, (v) => (v < 0 ? -1 : Math.min(1, v)));
LIMITS.set('frame.aspect', (v) => (['original', '1:1', '6:7', '3:4', '2:3', '16:9'].includes(v) ? v : undefined));
LIMITS.set('frame.rotate', (v) => ([0, 90, 180, 270].includes(v) ? v : undefined));
LIMITS.set('output.space', (v) => (['sRGB', 'Display P3', 'ProPhoto RGB', 'ITU-R BT.2020', 'ACEScg'].includes(v) ? v : undefined));
/** Keeps only known fields with the right type and range; anything else falls back to `base`. */
export function sanitize<T>(base: T, input: any, path = ''): T {
  if (base === null || typeof base !== 'object') {
    if (typeof input !== typeof base || (typeof input === 'number' && !Number.isFinite(input))) return base;
    const f = LIMITS.get(path);
    return f ? f(input) ?? base : (input as T);
  }
  if (input === null || typeof input !== 'object') return base;
  const out: any = Array.isArray(base) ? [] : {};
  for (const k of Object.keys(base)) out[k] = sanitize((base as any)[k], Object.hasOwn(input, k) ? input[k] : undefined, path ? `${path}.${k}` : k);
  return out;
}
