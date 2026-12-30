import { useEffect, useRef, useState } from 'react';
import { ACCEPT } from '../codec/formats';
import { type L, useLang, useT } from '../i18n';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/controls';
import { closePhoto, openPhoto } from './controller';
import { ExportSheet } from './ExportSheet';
import { Landing } from './Landing';
import { Footer, LegalPage, isPage } from './Legal';
import { Panel } from './Panel';
import { TABS } from './schema';
import { Strip, groupOf } from './Strip';
import { useApp } from './store';
import { Viewer } from './Viewer';

const useHash = () => { const [h, set] = useState(location.hash); useEffect(() => { const f = () => { set(location.hash); scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []); return h.replace(/^#\/?/, ''); };

export function App() {
  const page = useHash(), photo = useApp((s) => s.photo), t = useT(), lang = useLang((s) => s.lang);
  useEffect(() => { document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'; document.title = t(['SOLBE · 光谱胶片暗房', 'SOLBE · Spectral film darkroom']); }, [lang]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const f = (e: BeforeUnloadEvent) => { if (useApp.getState().past.length) e.preventDefault(); }; addEventListener('beforeunload', f); return () => removeEventListener('beforeunload', f); }, []);
  // The editor stays mounted behind a legal page, so zoom and history survive reading it.
  return (
    <>
      {isPage(page) && <LegalPage page={page} />}
      <div hidden={isPage(page)} className="app">{photo ? <Editor active={!isPage(page)} /> : <Landing />}</div>
      <Toast />
    </>
  );
}

const zoom = (a: string) => window.dispatchEvent(new CustomEvent('solbe:zoom', { detail: a }));
const fullscreen = () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());

function Editor({ active }: { active: boolean }) {
  const t = useT(), input = useRef<HTMLInputElement>(null), [over, setOver] = useState(false);
  const photo = useApp((s) => s.photo)!, past = useApp((s) => s.past.length), future = useApp((s) => s.future.length), compare = useApp((s) => s.compare), loupe = useApp((s) => s.loupe), held = useApp((s) => s.held), dialog = useApp((s) => s.dialog), opening = useApp((s) => s.opening);
  const { undo, redo, say } = useApp.getState(), set = useApp.setState, hold = (v: boolean) => set({ held: v });

  useEffect(() => {
    if (photo.notices.length) say(NOTICE[photo.notices[0]]);
  }, [photo]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active) return;
    const down = (e: KeyboardEvent) => {
      const s = useApp.getState(), el = e.target as HTMLElement, mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      if (s.dialog || /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || e.altKey) return;
      const done = () => e.preventDefault();
      if (mod) {
        if (k === 'z') { done(); (e.shiftKey ? s.redo : s.undo)(); } else if (k === 'y') { done(); s.redo(); } else if (k === 'e') { done(); set({ dialog: 'export' }); } else if (k === 'o') { done(); input.current?.click(); }
        return;
      }
      if (k === '\\' || (k === ' ' && !/^(BUTTON|A)$/.test(el.tagName))) { done(); if (!e.repeat) hold(true); }
      else if (/^[1-6]$/.test(k)) set({ tab: TABS[Number(k) - 1].key });
      else if (k === 's') set({ compare: s.compare === 'off' ? 'split' : 'off' });
      else if (k === 'l') set({ loupe: !s.loupe });
      else if (k === 'i') set({ dialog: 'info' });
      else if (k === '?') set({ dialog: 'keys' });
      else if (k === 'f') fullscreen();
      else if (k === '0') zoom('fit'); else if (k === '9') zoom('one'); else if (k === '=' || k === '+') zoom('in'); else if (k === '-') zoom('out');
      else if (k === '[' || k === ']') { const all = s.stocks.filter((x) => x.stage === 'filming'), list = ['negative', 'slide', 'cine'].flatMap((g) => all.filter((x) => groupOf(x) === g)), i = list.findIndex((x) => x.stock === s.recipe.film); s.chooseFilm(list[(i + (k === ']' ? 1 : -1) + list.length) % list.length].stock); }
    };
    const up = (e: KeyboardEvent) => { if (e.key === '\\' || e.key === ' ') hold(false); }, blur = () => hold(false);
    const paste = (e: ClipboardEvent) => { const f = [...(e.clipboardData?.files ?? [])][0]; if (f) void openPhoto(f); };
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', blur); addEventListener('paste', paste);
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', blur); removeEventListener('paste', paste); };
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const B = ({ icon, label, onClick, pressed, disabled, cls }: { icon: string; label: string; onClick: () => void; pressed?: boolean; disabled?: boolean; cls?: string }) => <button type="button" className={`ib ${cls ?? ''}`} aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon} /></button>;
  return (
    <div className="editor" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={(e) => { e.preventDefault(); setOver(false); if (e.dataTransfer.files[0]) void openPhoto(e.dataTransfer.files[0]); }}>
      <header className="top">
        <button type="button" className="top__logo" aria-label={t(['关闭照片，回到首页', 'Close photo and go home'])} title={t(['回到首页', 'Home'])} onClick={closePhoto}><img src="./icon.png" width={26} height={26} alt="" /></button>
        <button type="button" className="top__file" title={t(['照片信息 (I)', 'Photo info (I)'])} onClick={() => set({ dialog: 'info' })}><b>{photo.name}</b><span>{photo.width} × {photo.height} · {photo.kind} · {photo.bits}-bit</span></button>
        <div className="top__group">{B({ icon: 'undo', label: t(['撤销 (Ctrl Z)', 'Undo (Ctrl Z)']), onClick: undo, disabled: !past })}{B({ icon: 'redo', label: t(['重做 (Ctrl Shift Z)', 'Redo (Ctrl Shift Z)']), onClick: redo, disabled: !future })}</div>
        <div className="top__group">
          <button type="button" className="ib" aria-label={t(['按住看原片 (\\)', 'Hold for original (\\)'])} title={t(['按住看原片 (\\)', 'Hold for original (\\)'])} aria-pressed={held} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); hold(true); }} onPointerUp={() => hold(false)} onPointerCancel={() => hold(false)} onContextMenu={(e) => e.preventDefault()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && hold(true)} onKeyUp={() => hold(false)}><Icon name="eye" /></button>
          {B({ icon: 'split', label: t(['分屏对比 (S)', 'Split compare (S)']), pressed: compare === 'split', onClick: () => set({ compare: compare === 'off' ? 'split' : 'off' }) })}
          {B({ icon: 'loupe', label: t(['1:1 放大镜 (L)', '1:1 loupe (L)']), pressed: loupe, onClick: () => set({ loupe: !loupe }) })}
          {B({ icon: 'full', label: t(['全屏 (F)', 'Full screen (F)']), onClick: fullscreen, cls: 'wide-only' })}
          {B({ icon: 'keys', label: t(['快捷键 (?)', 'Shortcuts (?)']), onClick: () => set({ dialog: 'keys' }), cls: 'wide-only' })}
        </div>
        <button type="button" className="tb top__open" onClick={() => input.current?.click()} aria-label={t(['打开另一张', 'Open another'])}><Icon name="open" size={16} /><span>{t(['打开', 'Open'])}</span></button>
        <button type="button" className="btn" onClick={() => set({ dialog: 'export' })}><Icon name="export" size={16} />{t(['导出', 'Export'])}</button>
        <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void openPhoto(f); e.target.value = ''; }} />
      </header>
      <Viewer key={`${photo.name}${photo.size}`} />
      <Strip />
      <Panel />
      <Footer slim />
      {(over || opening) && <div className="veil"><p>{opening ? t([`正在打开 ${opening}`, `Opening ${opening}`]) : t(['松开即可打开这张照片', 'Release to open this photo'])}</p></div>}
      {dialog === 'export' && <ExportSheet />}
      {dialog === 'info' && <Info />}
      {dialog === 'keys' && <Keys />}
    </div>
  );
}

const NOTICE: Record<string, L> = {
  'lut-profile': ['内嵌的色彩配置基于查找表，已由浏览器转换为 8-bit 读入。', 'The embedded profile is table-based, so the browser converted it and the photo was read as 8-bit.'],
  hdr: ['这是 HDR 照片，已按标准动态范围读入。', 'This is an HDR photo and was read as standard dynamic range.'],
  cmyk: ['CMYK 照片已转换为 RGB。', 'The CMYK photo was converted to RGB.'],
  'eight-bit': ['此格式由浏览器解码，以 8-bit 读入。', 'The browser decoded this format, so it was read as 8-bit.'],
  alpha: ['透明区域已填为白色。', 'Transparent areas were filled with white.'],
};
function Info() {
  const t = useT(), p = useApp((s) => s.photo)!, e = p.exif;
  const rows: [L, string][] = [
    [['文件', 'File'], p.name], [['尺寸', 'Size'], `${p.width} × ${p.height} (${((p.width * p.height) / 1e6).toFixed(1)} MP)`], [['格式', 'Format'], `${p.kind} · ${p.bits}-bit · ${(p.size / 1e6).toFixed(1)} MB`], [['色彩', 'Colour'], p.profile],
    [['相机', 'Camera'], [e?.make && !e.model.startsWith(e.make) ? e.make : '', e?.model].filter(Boolean).join(' ')], [['镜头', 'Lens'], e?.lens ?? ''],
    [['曝光', 'Exposure'], [e?.focal ? `${Number(e.focal.toFixed(1))} mm` : '', e?.aperture ? `f/${Number(e.aperture.toFixed(1))}` : '', e?.exposure ? (e.exposure < 0.4 ? `1/${Math.round(1 / e.exposure)} s` : `${Number(e.exposure.toFixed(1))} s`) : '', e?.iso ? `ISO ${e.iso}` : ''].filter(Boolean).join(' · ')],
    [['时间', 'Date'], e?.date ?? ''], [['位置', 'Location'], e?.gps ? t(['含拍摄位置，导出时默认去除', 'Present, removed on export by default']) : ''],
  ];
  return <Sheet title={t(['照片信息', 'Photo info'])} onClose={() => useApp.setState({ dialog: null })}><dl className="info">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k[1]}><dt>{t(k)}</dt><dd>{v}</dd></div>)}</dl>{p.notices.map((n) => <p key={n} className="note">{t(NOTICE[n])}</p>)}</Sheet>;
}
function Keys() {
  const t = useT(), K: [string, L][] = [['Ctrl/⌘ Z', ['撤销', 'Undo']], ['Ctrl/⌘ ⇧ Z', ['重做', 'Redo']], ['Ctrl/⌘ E', ['导出', 'Export']], ['Ctrl/⌘ O', ['打开照片', 'Open photo']], ['\\', ['按住看原片', 'Hold for original']], ['S', ['分屏对比', 'Split compare']], ['L', ['放大镜', 'Loupe']], ['[  ]', ['上一卷 / 下一卷胶片', 'Previous / next film']], ['1 – 6', ['切换面板', 'Switch panel tab']], ['0', ['适应窗口', 'Fit']], ['9', ['100%', '100%']], ['+  −', ['缩放', 'Zoom']], ['F', ['全屏', 'Full screen']], ['⇧', ['拖动滑块时按住，精细调节', 'Hold while dragging a slider for fine control']]];
  return <Sheet title={t(['快捷键', 'Shortcuts'])} onClose={() => useApp.setState({ dialog: null })}><dl className="info keys">{K.map(([k, l]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{t(l)}</dd></div>)}</dl></Sheet>;
}
function Toast() {
  const toast = useApp((s) => s.toast), t = useT();
  useEffect(() => { if (!toast) return; const i = setTimeout(() => useApp.setState({ toast: null }), toast.bad ? 8000 : 4200); return () => clearTimeout(i); }, [toast]);
  return <div className="toast-area" role="status" aria-live="polite">{toast && <button key={toast.id} type="button" className="toast" data-bad={toast.bad} onClick={() => useApp.setState({ toast: null })}>{t(toast.text)}</button>}</div>;
}
