import { useEffect, useMemo, useRef, useState } from 'react';
import { type Depth, type ExportOptions, FORMATS, defaultExport, format, isLossless } from '../codec/formats';
import type { OutputSpace } from '../engine/params';
import { type L, useT } from '../i18n';
import { Icon } from '../ui/Icon';
import { Segmented, Select, Sheet, Switch } from '../ui/controls';
import SelectionList from '../ui/pin/SelectionList';
import SlingSlider from '../ui/pin/SlingSlider';
import { createRevealEngine } from '../ui/pin/revealEngine';
import { cancelExport, download, explain, exportPhoto } from './controller';
import { save, useApp } from './store';

const ABOUT: Record<string, L> = {
  tiff: ['后期与印刷的首选。16-bit 整数或 32-bit 浮点，完整保留引擎算出的每一级层次。', 'Best for further editing and print. 16-bit integer or 32-bit float keeps every level the engine computed.'],
  png: ['无损压缩，几乎处处可用。16-bit 适合存档，8-bit 适合网页。', 'Lossless and opens almost anywhere. 16-bit to archive, 8-bit for the web.'],
  jpeg: ['体积小、兼容性最好。有损压缩，只适合分享。', 'Small and universal. Lossy, so use it for sharing.'],
  webp: ['网页格式，可选无损。', 'Web format with an optional lossless mode.'],
  avif: ['高压缩率，支持 10 / 12-bit 与广色域。不写入拍摄信息。', 'High compression with 10 / 12-bit and wide gamut. Shooting data is not written.'],
  jxl: ['新一代格式，可选无损。此处输出 8-bit sRGB。', 'Next-generation format with optional lossless. Written here as 8-bit sRGB.'],
  exr: ['线性光浮点，供合成与调色软件使用。', 'Linear-light float for compositing and grading.'],
  bmp: ['未压缩，供老软件使用。', 'Uncompressed, for older software.'],
};
const SPACE: Record<OutputSpace, string> = { sRGB: 'sRGB', 'Display P3': 'Display P3', 'ITU-R BT.2020': 'BT.2020', 'ProPhoto RGB': 'ProPhoto RGB', ACEScg: 'ACEScg' };
const ACCENT: Record<string, string> = { always: '#ff6738', optional: '#f2ad1f', never: '#8a8a8a' };
const bytes = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
type Job = { state: 'idle' } | { state: 'busy'; p: number; stage: 'render' | 'encode' } | { state: 'done'; blob: Blob; name: string; width: number; height: number };

export function ExportSheet() {
  const t = useT(), o = useApp((s) => s.exportOptions), frame = useApp((s) => s.preview?.frame), photo = useApp((s) => s.photo)!, { say } = useApp.getState();
  const [job, setJob] = useState<Job>({ state: 'idle' }), f = format(o.format), lossless = isLossless(o), busy = job.state === 'busy', alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const set = (p: Partial<ExportOptions>) => { const n = { ...o, ...p }; useApp.setState({ exportOptions: n }); save('export', { ...n, longEdge: null, keepGps: false }); setJob({ state: 'idle' }); };
  const long = frame ? Math.max(frame.width, frame.height) : 0, sizes = [6000, 4096, 3000, 2048, 1080].filter((v) => v < long), k = o.longEdge && long ? Math.min(1, o.longEdge / long) : 1;
  const items = useMemo(() => FORMATS.map((x) => ({ label: x.label, accent: ACCENT[x.lossless], dark: '#1a0d07', activeText: '#140a05' })), []);
  const close = () => { if (busy) cancelExport(); useApp.setState({ dialog: null }); };
  const run = async () => {
    setJob({ state: 'busy', p: 0, stage: 'render' });
    try {
      const r = await exportPhoto(o, (p, stage) => alive.current && setJob({ state: 'busy', p, stage }));
      if (!alive.current) return;
      download(r.blob, r.name);
      setJob({ state: 'done', ...r });
    } catch (e) { if (alive.current) setJob({ state: 'idle' }); const m = e instanceof Error ? e.message : ''; say(explain(e), m !== 'cancelled'); }
  };
  const progress = job.state === 'busy' ? (job.stage === 'render' ? job.p * 0.85 : 0.85 + job.p * 0.15) : job.state === 'done' ? 1 : null;
  return (
    <Sheet title={t(['导出', 'Export'])} onClose={close} wide>
      <div className="export">
        <div className="export__formats" inert={busy}>
          <SelectionList theme="dark" label={t(['文件格式', 'File format'])} items={items} defaultValue={FORMATS.findIndex((x) => x.id === o.format)} onChange={(i) => { const id = FORMATS[i].id; if (id !== useApp.getState().exportOptions.format) set({ ...defaultExport(id), longEdge: o.longEdge, keepExif: o.keepExif, keepGps: o.keepGps, quality: o.quality }); }} />
          <ul className="legend"><li style={{ color: ACCENT.always }}>{t(['始终无损', 'Always lossless'])}</li><li style={{ color: ACCENT.optional }}>{t(['可选无损', 'Lossless optional'])}</li><li style={{ color: ACCENT.never }}>{t(['有损', 'Lossy'])}</li></ul>
        </div>
        <div className="export__side">
          <Reveal progress={progress} />
          <p className="export__about"><b data-lossless={lossless}>{lossless ? t(['无损', 'Lossless']) : t(['有损', 'Lossy'])}</b>{t(ABOUT[o.format])}</p>
          <div className="export__opts" inert={busy}>
            {f.depths.length > 1 && <div className="row"><span>{t(['位深', 'Bit depth'])}</span><Segmented<Depth> label={t(['位深', 'Bit depth'])} value={o.depth} options={[...f.depths].sort((a, b) => a - b).map((d) => [d, o.format === 'exr' ? (d === 16 ? 'Half' : 'Float') : d === 32 ? t(['32 浮点', '32 float']) : `${d}-bit`])} onChange={(depth) => set({ depth })} /></div>}
            {f.lossless === 'optional' && <div className="row"><span>{t(['无损压缩', 'Lossless'])}</span><Switch label={t(['无损压缩', 'Lossless'])} on={o.lossless} onChange={(v) => set({ lossless: v })} /></div>}
            {f.quality && !lossless && <div className="export__quality"><span>{t(['画质', 'Quality'])}</span><SlingSlider key={o.format} theme="dark" label={t(['画质', 'Quality'])} defaultValue={o.quality} hint={t(['拖动竖条设置，或把小球向后拉再松开', 'Drag the bars, or pull the ball back and let go'])} onChange={(v) => { const q = Math.max(1, Math.round(v)); if (q !== useApp.getState().exportOptions.quality) { const n = { ...useApp.getState().exportOptions, quality: q }; useApp.setState({ exportOptions: n }); save('export', { ...n, longEdge: null, keepGps: false }); } }} /></div>}
            {f.spaces.length > 1 && <div className="row"><span>{t(['色彩空间', 'Colour space'])}</span><Select label={t(['色彩空间', 'Colour space'])} value={o.space} options={f.spaces.map((s) => [s, SPACE[s]])} onChange={(space) => set({ space })} /></div>}
            <div className="row"><span>{t(['尺寸', 'Size'])}</span><Select label={t(['尺寸', 'Size'])} value={o.longEdge ?? 0} options={[[0, t(['原始尺寸', 'Full size'])], ...sizes.map((v) => [v, t([`长边 ${v} px`, `${v} px long edge`])] as [number, string])]} onChange={(v) => set({ longEdge: v || null })} /></div>
            {f.metadata && photo.exif && <div className="row"><span>{t(['保留拍摄信息', 'Keep shooting data'])}</span><Switch label={t(['保留拍摄信息', 'Keep shooting data'])} on={o.keepExif} onChange={(v) => set({ keepExif: v })} /></div>}
            {f.metadata && photo.exif?.gps && o.keepExif && <div className="row"><span>{t(['保留拍摄位置', 'Keep location'])}</span><Switch label={t(['保留拍摄位置', 'Keep location'])} on={o.keepGps} onChange={(v) => set({ keepGps: v })} /></div>}
          </div>
          <div className="export__go">
            <span className="export__size" aria-live="polite">{job.state === 'done' ? `${job.width} × ${job.height} · ${bytes(job.blob.size)}` : job.state === 'busy' ? `${job.stage === 'render' ? t(['渲染', 'Rendering']) : t(['编码', 'Encoding'])} ${Math.round((progress ?? 0) * 100)}%` : frame ? `${Math.round(frame.width * k)} × ${Math.round(frame.height * k)}` : ''}</span>
            {busy ? <button type="button" className="btn btn--quiet" onClick={cancelExport}>{t(['取消', 'Cancel'])}</button>
              : job.state === 'done' ? <button type="button" className="btn" onClick={() => download(job.blob, job.name)}><Icon name="download" size={16} />{t(['再次下载', 'Download again'])}</button>
              : <button type="button" className="btn" onClick={() => void run()}><Icon name="export" size={16} />{t(['导出', 'Export'])} {f.label}</button>}
          </div>
        </div>
      </div>
    </Sheet>
  );
}

/** The finished picture develops in step with the export (Pin UI Progress Image engine). */
function Reveal({ progress }: { progress: number | null }) {
  const ref = useRef<HTMLCanvasElement>(null), engine = useRef<ReturnType<typeof createRevealEngine> | null>(null), shown = useRef(1);
  const [bitmap] = useState(() => useApp.getState().preview?.bitmap), ratio = bitmap ? bitmap.width / bitmap.height : 1.5;
  useEffect(() => {
    if (!bitmap?.width || !ref.current) return;
    const copy = document.createElement('canvas'), k = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    copy.width = Math.round(bitmap.width * k); copy.height = Math.round(bitmap.height * k);
    copy.getContext('2d')!.drawImage(bitmap, 0, 0, copy.width, copy.height);
    const e = createRevealEngine(ref.current, copy), build = () => { if (e.build()) { e.draw(shown.current, 'fog'); engine.current = e; } };
    build();
    const ro = new ResizeObserver(() => { if (`${ref.current!.clientWidth}x${ref.current!.clientHeight}` !== e.size) build(); });
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [bitmap]);
  useEffect(() => {
    let raf = 0;
    const to = progress ?? 1;
    const step = () => { const d = to - shown.current; shown.current = Math.abs(d) < 0.004 || to < shown.current ? to : shown.current + d * 0.18; engine.current?.draw(shown.current, 'fog'); if (shown.current !== to) raf = requestAnimationFrame(step); };
    step();
    return () => cancelAnimationFrame(raf);
  }, [progress]);
  return <canvas ref={ref} className="reveal" style={{ aspectRatio: String(ratio) }} aria-hidden="true" />;
}
