/** Right-hand panel: six tabs, three depth levels, all generated from the schema. */
import { useMemo, useState } from 'react';
import type { Aspect } from '../engine/params';
import { type L, useLang, useT } from '../i18n';
import { Icon } from '../ui/Icon';
import { Pad, Ruler, Segmented, Select, Switch } from '../ui/controls';
import LiquidTabs from '../ui/pin/LiquidTabs';
import ThermalDial from '../ui/pin/ThermalDial';
import { type Control, type Ctx, type Level, SECTIONS, type Section, TABS, changed, getPath, sectionPaths } from './schema';
import { ensureDepth, explain } from './controller';
import { defaultsFor, save, useApp } from './store';
import { stripe, stockName } from './stocks';

const LEVELS: [Level, L][] = [[0, ['基础', 'Basic']], [1, ['进阶', 'More']], [2, ['专家', 'Expert']]];
const drag = (dragging: boolean) => useApp.setState(dragging ? { dragging, gesture: null } : { dragging });

export function Panel() {
  const t = useT(), tab = useApp((s) => s.tab), level = useApp((s) => s.level), recipe = useApp((s) => s.recipe), stocks = useApp((s) => s.stocks), filters = useApp((s) => s.filters), raw = useApp((s) => !!s.photo?.raw);
  const film = stocks.find((s) => s.stock === recipe.film)!;
  const def = useMemo(() => defaultsFor(recipe, film, filters), [recipe, film, filters]);
  const ctx: Ctx = { r: recipe, film, raw };
  const sections = SECTIONS[tab].filter((s) => (s.level ?? 0) <= level && (s.when?.(ctx) ?? true));
  const deeper = SECTIONS[tab].filter((s) => s.when?.(ctx) ?? true).reduce((n, s) => n + s.items.filter((i) => Math.max(i.level ?? 0, s.level ?? 0) > level && (i.when?.(ctx) ?? true)).length, 0);
  const next = LEVELS[level + 1], filmTab = tab !== 'photo' && tab !== 'lens';
  const setLevel = (l: Level) => { save('level', l); useApp.setState({ level: l }); };
  return (
    <aside className="panel" aria-label={t(['调整', 'Adjustments'])}>
      <LiquidTabs label={t(['调整分类', 'Adjustment groups'])} active={tab} onSelect={(k) => useApp.setState({ tab: k })}
        tabs={TABS.map((x) => ({ key: x.key, label: t(x.label), dot: SECTIONS[x.key].some((s) => (s.when?.(ctx) ?? true) && changed(recipe, def, sectionPaths(s))) }))}>
        <div className="panel__body">
          {recipe.bypass && filmTab && <p className="note">{t(['当前没有使用胶片。在下方胶片栏选择一卷，即可继续调整。', 'No film is loaded. Pick one from the strip below to continue.'])}</p>}
          {sections.map((s) => <SectionView key={s.id} s={s} ctx={ctx} def={def} level={level} />)}
          {next && deeper > 0 && !(recipe.bypass && filmTab) && <button type="button" className="deeper" onClick={() => setLevel(next[0])}>{t([`还有 ${deeper} 项，切换到${next[1][0]}`, `${deeper} more under ${next[1][1]}`])}<Icon name="chevron" size={14} /></button>}
        </div>
      </LiquidTabs>
      <footer className="panel__foot">
        <Segmented label={t(['参数深度', 'Depth'])} value={level} options={LEVELS.map(([v, l]) => [v, t(l)])} onChange={setLevel} />
        <button type="button" className="tb" onClick={() => useApp.getState().resetAll()}><Icon name="reset" size={15} />{t(['全部复位', 'Reset all'])}</button>
      </footer>
    </aside>
  );
}

const closedMemory = new Map<string, boolean>();
function SectionView({ s, ctx, def, level }: { s: Section; ctx: Ctx; def: Ctx['r']; level: Level }) {
  const t = useT(), [closed, setClosed] = useState(closedMemory.get(s.id) ?? !!s.closed), { edit, resetPaths } = useApp.getState();
  const items = s.items.filter((i) => (i.level ?? 0) <= level && (i.when?.(ctx) ?? true)), paths = sectionPaths(s), dirty = changed(ctx.r, def, paths);
  const toggle = () => { closedMemory.set(s.id, !closed); setClosed(!closed); };
  if (s.items.every((i) => i.kind === 'note')) return <>{s.items.map((i, k) => <p key={k} className="note">{t((i as { text: L }).text)}</p>)}</>;
  return (
    <section className="sec" data-closed={closed || !items.length}>
      <header className="sec__head">
        <button type="button" className="sec__title" aria-expanded={!closed} onClick={toggle}><Icon name="chevron" size={13} />{t(s.title)}</button>
        {dirty && <button type="button" className="sec__reset" onClick={() => resetPaths(paths)}>{t(['复位', 'Reset'])}</button>}
        {s.toggle && <Switch label={t(s.title)} on={getPath(ctx.r, s.toggle)} onChange={(v) => { edit(s.toggle!, v); if (v && closed) toggle(); }} />}
      </header>
      {!closed && items.length > 0 && <div className="sec__body">{items.map((c, i) => <ControlView key={'path' in c ? c.path : `${c.kind}${i}`} c={c} ctx={ctx} def={def} />)}</div>}
    </section>
  );
}

function ControlView({ c, ctx, def }: { c: Control; ctx: Ctx; def: Ctx['r'] }) {
  const t = useT(), { edit, resetPaths, setScan } = useApp.getState(), r = ctx.r, hint = t(['双击复位', 'Double-click to reset']);
  switch (c.kind) {
    case 'slider': return <Ruler label={t(c.label)} value={getPath(r, c.path)} def={getPath(def, c.path)} min={c.min} max={c.max} step={c.step} unit={c.unit} signed={c.signed} resetHint={hint} onChange={(v) => edit(c.path, v)} onDrag={drag} />;
    case 'toggle': return <div className="row"><span>{t(c.label)}</span><Switch label={t(c.label)} on={getPath(r, c.path)} onChange={(v) => edit(c.path, v)} /></div>;
    case 'select': {
      const o = c.options.map(([v, l]) => [v, t(l)] as [string | number, string]);
      return <div className={c.wide ? 'row' : 'row row--stack'}><span>{t(c.label)}</span>{c.wide ? <Select label={t(c.label)} value={getPath(r, c.path)} options={o} onChange={(v) => edit(c.path, v)} /> : <Segmented label={t(c.label)} value={getPath(r, c.path)} options={o} onChange={(v) => edit(c.path, v)} />}</div>;
    }
    case 'pad': return <Pad label={t(c.label)} center={c.center} cubic={c.cubic} onDrag={drag} onReset={() => resetPaths([c.x.path, c.y.path])}
      x={{ ...c.x, label: t(c.x.label), value: getPath(r, c.x.path), set: (v) => edit(c.x.path, v) }} y={{ ...c.y, label: t(c.y.label), value: getPath(r, c.y.path), set: (v) => edit(c.y.path, v) }} />;
    case 'temperature': return (
      <div className="dial">
        <ThermalDial size={226} value={r.basic.temperature} label={t(['色温', 'Temperature'])} names={[t(['冷调', 'COOL']), t(['中性', 'NEUTRAL']), t(['暖调', 'WARM'])]} onChange={(v) => { const s = useApp.getState(); s.edit('basic.temperature', v); }} onReset={() => resetPaths(['basic.temperature'])} />
      </div>
    );
    case 'frame': return <Frame />;
    case 'focus': return <Focus />;
    case 'scanMode': return (
      <div className="choices">
        {([[false, ['印到相纸', 'Print on paper'], ['经放大机投到相纸，反差与色彩更厚', 'Enlarged onto paper, richer contrast']], [true, ['直接扫描', 'Direct scan'], ['冲扫店流程，保留更多层次', 'Lab scan, more latitude']]] as [boolean, L, L][]).map(([v, l, d]) => (
          <button key={String(v)} type="button" className="choice" aria-pressed={r.scanFilm === v} disabled={ctx.film.type === 'positive' && !v} onClick={() => r.scanFilm !== v && setScan(v)}><b>{t(l)}</b><span>{ctx.film.type === 'positive' && !v ? t(['反转片直接成正像，无需相纸', 'Slide film is already positive']) : t(d)}</span></button>
        ))}
      </div>
    );
    case 'paper': return <Papers />;
    case 'curve': return <Curve />;
    default: return null;
  }
}

function Frame() {
  const t = useT(), f = useApp((s) => s.recipe.frame), { edit } = useApp.getState();
  const A: [Aspect, string][] = [['original', t(['原始', 'Full'])], ['1:1', '1:1'], ['6:7', '6:7'], ['3:4', '3:4'], ['2:3', '2:3'], ['16:9', '16:9']];
  return (
    <>
      <Segmented label={t(['比例', 'Aspect'])} value={f.aspect} options={A} onChange={(v) => edit('frame.aspect', v)} />
      <div className="row row--btns">
        <button type="button" className="tb" onClick={() => edit('frame.rotate', (f.rotate + 90) % 360)}><Icon name="rotate" size={15} />{t(['旋转 90°', 'Rotate 90°'])}</button>
        <button type="button" className="tb" aria-pressed={f.flip} onClick={() => edit('frame.flip', !f.flip)}><Icon name="flip" size={15} />{t(['水平翻转', 'Flip'])}</button>
      </div>
    </>
  );
}

function Focus() {
  const t = useT(), depth = useApp((s) => s.depth), view = useApp((s) => s.depthView), auto = useApp((s) => s.recipe.lens.focusX < 0), { resetPaths, say } = useApp.getState();
  if (depth.state === 'failed') return <div className="row"><span>{t(['深度模型未能运行', 'The depth model could not run'])}</span><button type="button" className="tb" onClick={() => void ensureDepth().catch((e) => say(explain(e), true))}>{t(['重试', 'Retry'])}</button></div>;
  if (depth.state !== 'ready') return <p className="note">{t(['正在分析画面远近，完成后自动虚化。', 'Working out distances. The blur appears when this is done.'])}</p>;
  return (
    <>
      <p className="note">{auto ? t(['已自动对焦。点按照片，可以改选对焦位置。', 'Focused automatically. Tap the photo to focus somewhere else.']) : t(['已对焦到所选位置。点按照片可以再次更改。', 'Focused where you tapped. Tap the photo to change it.'])}</p>
      <div className="row row--btns">
        <button type="button" className="tb" aria-pressed={auto} onClick={() => !auto && resetPaths(['lens.focusX', 'lens.focusY'])}>{t(['自动对焦', 'Auto focus'])}</button>
        <button type="button" className="tb" aria-pressed={view} onClick={() => useApp.setState({ depthView: !view })}><Icon name="eye" size={15} />{t(['查看景深', 'Show focus depth'])}</button>
      </div>
      {view && <p className="note">{t(['绿色在焦内，红色在焦点之前，蓝色在焦点之后。', 'Green is in focus, red is in front of it, blue is behind it.'])}</p>}
    </>
  );
}

function Papers() {
  const stocks = useApp((s) => s.stocks), print = useApp((s) => s.recipe.print), { choosePaper } = useApp.getState(), t = useT();
  return (
    <div className="papers" role="radiogroup" aria-label={t(['相纸', 'Paper'])}>
      {stocks.filter((s) => s.stage === 'printing').map((s) => { const [brand, name] = stockName(s); return (
        <button key={s.stock} type="button" role="radio" aria-checked={s.stock === print} className="paper" style={{ '--stripe': stripe(s) } as React.CSSProperties} onClick={() => choosePaper(s.stock)}>
          <i /><b>{name}</b><span>{brand}{s.use === 'cine' ? t([' · 放映拷贝', ' · release print']) : ''}</span>
        </button>
      ); })}
    </div>
  );
}

/** Characteristic curves of the loaded film, from its measured data. */
function Curve() {
  const t = useT(), lang = useLang((s) => s.lang), film = useApp((s) => s.stocks.find((x) => x.stock === s.recipe.film)), ev = useApp((s) => s.recipe.camera.ev);
  if (!film) return null;
  const [brand, name] = stockName(film), max = Math.max(...film.trace.flat().map((v) => v ?? 0)), W = 300, H = 74;
  return (
    <figure className="curve" style={{ '--stripe': stripe(film) } as React.CSSProperties}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t([`${film.name} 的特性曲线`, `Characteristic curves of ${film.name}`])} lang={lang}>
        {film.trace.map((c, i) => <polyline key={i} fill="none" stroke={['#ff6b5e', '#6fcf7f', '#6aa5ff'][i]} strokeWidth="1.4" strokeLinejoin="round" points={c.map((v, k) => (v === null ? null : `${((k / (c.length - 1)) * W).toFixed(1)},${(H - 3 - (v / max) * (H - 8)).toFixed(1)}`)).filter(Boolean).join(' ')} />)}
        <line x1={W / 2 + ev * 13} x2={W / 2 + ev * 13} y1="0" y2={H} stroke="currentColor" strokeDasharray="2 3" opacity=".45" />
      </svg>
      <figcaption><b>{name}</b><span>{brand} · {film.type === 'positive' ? t(['反转片', 'Slide']) : film.use === 'cine' ? t(['电影负片', 'Cine negative']) : t(['彩色负片', 'Colour negative'])}</span></figcaption>
    </figure>
  );
}
