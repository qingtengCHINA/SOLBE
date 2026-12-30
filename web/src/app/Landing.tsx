import { useRef } from 'react';
import { ACCEPT } from '../codec/formats';
import { type L, useT } from '../i18n';
import { Icon } from '../ui/Icon';
import DynamicDropZone from '../ui/pin/DynamicDropZone';
import { ERRORS, explain, openPhoto } from './controller';
import { Footer } from './Legal';
import { samplePhoto } from './sample';
import { useApp } from './store';

const FACTS: [L, L][] = [
  [['按光谱计算', 'Computed as spectra'], ['从曝光、显影到印相与扫描，逐步模拟 20 种胶片和 8 种相纸，不是套滤镜。', 'Exposure, development, printing and scanning of 20 films and 8 papers, step by step. Not a filter.']],
  [['由浅入深', 'As deep as you like'], ['一键风格起步，需要时再展开到专家参数，直到乳剂颗粒与红晕半径。', 'Start with one tap, then open up as far as grain and halation radius.']],
  [['留在本机', 'Stays with you'], ['照片只在浏览器里处理，不上传。', 'Photos are processed in the browser and never uploaded.']],
];

export function Landing() {
  const t = useT(), input = useRef<HTMLInputElement>(null), opening = useApp((s) => s.opening), boot = useApp((s) => s.boot), err = useApp((s) => s.bootError);
  const busy = !!opening || boot === 'loading';
  return (
    <div className="landing">
      <header className="landing__top"><img src="./icon.png" width={30} height={30} alt="" /><b>SOLBE</b></header>
      <main>
        <section className="hero">
          <div className="hero__text">
            <h1>{t(['让照片重新经过一次胶片', 'Put your photo through film'])}</h1>
            <p>{t(['导入照片，选一卷胶片，印到相纸或直接扫描，再以 16-bit 无损格式带走。', 'Open a photo, load a film, print it or scan it, and take it away in lossless 16-bit.'])}</p>
          </div>
          {boot === 'failed'
            ? <div className="fail" role="alert"><b>{t(['无法启动胶片引擎', 'The film engine could not start'])}</b><p>{t(ERRORS[err] ?? [`请刷新页面重试（${err}）`, `Reload the page to try again (${err})`])}</p></div>
            : <div className="hero__drop">
                <DynamicDropZone theme="dark" busy={busy} onDrop={(f) => void openPhoto(f[0])} onOpen={() => input.current?.click()}
                  labels={{ idle: t(['拖入照片，或点击选择', 'Drop a photo, or click to choose']), release: t(['松开即可打开', 'Release to open']), busy: opening ? t(['正在解码照片', 'Decoding photo']) : t(['正在准备引擎', 'Preparing engine']), aria: t(['选择要处理的照片', 'Choose a photo']) }} />
                <input ref={input} type="file" accept={ACCEPT} hidden data-testid="file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void openPhoto(f); e.target.value = ''; }} />
                <button type="button" className="tb" disabled={busy} onClick={() => void samplePhoto().then(openPhoto).catch((e) => useApp.getState().say(explain(e), true))}>{t(['没有照片？用示例照片试试', 'No photo? Try the sample'])}<Icon name="arrow" size={14} /></button>
              </div>}
        </section>
        <section className="facts">{FACTS.map(([a, b]) => <div key={a[1]}><h2>{t(a)}</h2><p>{t(b)}</p></div>)}</section>
        <section className="io">
          <div><h2>{t(['可以导入', 'Opens'])}</h2><p>JPEG, PNG, TIFF, HEIC, WebP, AVIF, JPEG XL, BMP, GIF, DNG, CR2, CR3, NEF, ARW, RAF, RW2, ORF, PEF…</p></div>
          <div><h2>{t(['无损导出', 'Saves losslessly'])}</h2><p>TIFF 8 / 16 / 32-bit, PNG 8 / 16-bit, OpenEXR, WebP, AVIF, JPEG XL, BMP</p></div>
          <div><h2>{t(['分享导出', 'Saves for sharing'])}</h2><p>JPEG, WebP, AVIF 10 / 12-bit, JPEG XL</p></div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
