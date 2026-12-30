/** Bottom strip: one-tap looks, film stocks previewed on the user's own photo, saved recipes. */
import { useEffect, useRef, useState } from 'react';
import { type L, useT } from '../i18n';
import { Icon } from '../ui/Icon';
import { LOOKS } from './looks';
import { stockName, stripe } from './stocks';
import { type Stock, useApp } from './store';

type Filter = 'looks' | 'negative' | 'slide' | 'cine' | 'mine';
const FILTERS: [Filter, L][] = [['looks', ['风格', 'Looks']], ['negative', ['负片', 'Negative']], ['slide', ['反转片', 'Slide']], ['cine', ['电影卷', 'Cine']], ['mine', ['我的配方', 'My recipes']]];
export const groupOf = (s: Stock): Filter => (s.type === 'positive' ? 'slide' : s.use === 'cine' ? 'cine' : 'negative');

function Thumb({ film }: { film: string }) {
  const ref = useRef<HTMLCanvasElement>(null), bitmap = useApp((s) => s.thumbs[film]);
  useEffect(() => {
    const c = ref.current;
    if (!c || !bitmap?.width) return;
    const x = c.getContext('2d')!, k = Math.max(c.width / bitmap.width, c.height / bitmap.height), w = bitmap.width * k, h = bitmap.height * k;
    x.drawImage(bitmap, (c.width - w) / 2, (c.height - h) / 2, w, h);
  }, [bitmap]);
  return <canvas ref={ref} width={168} height={112} data-ready={!!bitmap} />;
}

export function Strip() {
  const t = useT(), recipe = useApp((s) => s.recipe), stocks = useApp((s) => s.stocks), presets = useApp((s) => s.presets);
  const { chooseFilm, applyLook, removePreset, savePreset, importRecipe, say } = useApp.getState();
  const [filter, setFilter] = useState<Filter>('looks'), [look, setLook] = useState(''), [naming, setNaming] = useState<string | null>(null), row = useRef<HTMLDivElement>(null);
  const film = stocks.find((s) => s.stock === recipe.film)!;
  useEffect(() => { row.current?.scrollTo({ left: 0 }); }, [filter]);
  // Film changes from the keyboard bring the matching card into view.
  useEffect(() => { row.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' }); }, [recipe.film]);
  const wheel = (e: React.WheelEvent<HTMLDivElement>) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY; };
  const saveNow = () => { if (naming?.trim()) { savePreset(naming.trim()); say(['已保存到「我的配方」', 'Saved to My recipes']); } setNaming(null); };
  const exportJSON = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(recipe, null, 2)], { type: 'application/json' })); a.download = `solbe-${recipe.film}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  const importJSON = async (f?: File) => { if (!f) return; try { if (f.size > 1e6 || !importRecipe(JSON.parse(await f.text()))) throw 0; say(['配方已载入', 'Recipe loaded']); } catch { say(['这不是有效的 SOLBE 配方文件', 'Not a valid SOLBE recipe file'], true); } };
  return (
    <div className="strip">
      <div className="strip__bar">
        <div className="chips" role="tablist" aria-label={t(['胶片分类', 'Film groups'])}>
          {FILTERS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={filter === k} onClick={() => setFilter(k)}>{t(l)}</button>)}
        </div>
        {naming !== null
          ? <form className="naming" onSubmit={(e) => { e.preventDefault(); saveNow(); }}><input autoFocus maxLength={40} value={naming} placeholder={t(['配方名称', 'Recipe name'])} aria-label={t(['配方名称', 'Recipe name'])} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') setNaming(null); }} /><button type="submit" className="tb">{t(['保存', 'Save'])}</button></form>
          : <button type="button" className="tb strip__save" onClick={() => setNaming(recipe.bypass ? '' : stockName(film)[1])}><Icon name="save" size={14} /><span>{t(['保存配方', 'Save recipe'])}</span></button>}
      </div>
      <div ref={row} className="cards" onWheel={wheel}>
        {filter !== 'mine' && <button type="button" className="card" aria-pressed={recipe.bypass} style={{ '--stripe': '#6b6b6b' } as React.CSSProperties} onClick={() => chooseFilm(null)}><Thumb film="" /><b>{t(['不用胶片', 'No film'])}</b><span>{t(['仅基础调整', 'Basic edits only'])}</span></button>}
        {filter === 'looks' && LOOKS.map((l) => (
          <button key={l.id} type="button" className="card" aria-pressed={!recipe.bypass && look === l.id && recipe.film === l.film} style={{ '--stripe': stripe({ stock: l.film }) } as React.CSSProperties} onClick={() => { applyLook(l); setLook(l.id); }}><Thumb film={`look:${l.id}`} /><b>{t(l.name)}</b><span>{t(l.hint)}</span></button>
        ))}
        {stocks.filter((s) => s.stage === 'filming' && groupOf(s) === filter).map((s) => { const [brand, name] = stockName(s); return (
          <button key={s.stock} type="button" className="card" aria-pressed={!recipe.bypass && s.stock === recipe.film} style={{ '--stripe': stripe(s) } as React.CSSProperties} onClick={() => { chooseFilm(s.stock); setLook(''); }}><Thumb film={s.stock} /><b>{name}</b><span>{brand}</span></button>
        ); })}
        {filter === 'mine' && (
          <>
            <div className="mine__io">
              <label className="tb"><Icon name="open" size={14} />{t(['载入配方文件', 'Load recipe file'])}<input type="file" accept=".json,application/json" hidden onChange={(e) => { void importJSON(e.target.files?.[0]); e.target.value = ''; }} /></label>
              <button type="button" className="tb" onClick={exportJSON}><Icon name="download" size={14} />{t(['导出当前配方', 'Export this recipe'])}</button>
            </div>
            {presets.map((p) => (
              <div key={p.id} className="card card--mine" style={{ '--stripe': stripe({ stock: p.recipe.film }) } as React.CSSProperties}>
                <button type="button" onClick={() => importRecipe({ ...p.recipe, frame: useApp.getState().recipe.frame })}><Thumb film={p.recipe.bypass ? '' : p.recipe.film} /><b>{p.name}</b><span>{p.recipe.bypass ? t(['无胶片', 'No film']) : stockName(stocks.find((s) => s.stock === p.recipe.film) ?? film)[1]}</span></button>
                <button type="button" className="card__x" aria-label={t([`删除配方 ${p.name}`, `Delete recipe ${p.name}`])} onClick={() => removePreset(p.id)}><Icon name="close" size={12} /></button>
              </div>
            ))}
            {!presets.length && <p className="mine__empty">{t(['调好之后点「保存配方」，就能在这里一键套用到别的照片。配方只存在这台设备的浏览器里。', 'Save a recipe and it appears here, ready for your next photo. Recipes stay in this browser.'])}</p>}
          </>
        )}
      </div>
    </div>
  );
}
