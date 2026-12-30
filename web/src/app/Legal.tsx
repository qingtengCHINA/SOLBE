/** Open-source notice, privacy and terms. Each has its own address so it can be linked to. */
import type { ReactNode } from 'react';
import { type L, useLang, useT } from '../i18n';
import { Icon } from '../ui/Icon';

export const CONTACT = 'https://www.qingtengstudio.com';
export const SOURCE = 'https://github.com/qingtengCHINA/SOLBE';
export type Page = 'open-source' | 'privacy' | 'terms';
export const PAGES: Record<Page, L> = { 'open-source': ['开源说明', 'Open source'], privacy: ['隐私说明', 'Privacy'], terms: ['使用条款', 'Terms'] };
export const isPage = (s: string): s is Page => Object.hasOwn(PAGES, s);

const A = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;

const CREDITS: [name: string, href: string, use: L, licence: string, file: string, dir?: string][] = [
  ['SOLBE (iOS)', 'https://github.com/shibten/SOLBE', ['网页版所移植的原始应用，作者 shibten', 'The original app this web version is ported from, by shibten'], 'GPL-3.0', 'GPL-3.0.txt'],
  ['spektrafilm 0.3.3', 'https://github.com/andreavolpato/spektrafilm', ['胶片引擎的算法来源，作者 Andrea Volpato', 'Source of the film engine, by Andrea Volpato'], 'GPL-3.0', 'GPL-3.0.txt'],
  ['spektrafilm profiles', 'https://github.com/andreavolpato/spektrafilm', ['28 份胶片与相纸光谱数据，及由此计算的查找表', '28 film and paper profiles and the tables computed from them'], 'CC BY-SA 4.0', 'spektrafilm-CC-BY-SA-4.0.txt'],
  ['Colour', 'https://github.com/colour-science/colour', ['色彩科学数据', 'Colour science data'], 'BSD-3-Clause', 'third-party-notices.txt'],
  ['Hanatos 2025', 'https://github.com/hanatos', ['RGB 到光谱的重建数据与方法', 'RGB-to-spectrum reconstruction data and method'], '见说明 / see notes', 'third-party-notices.txt'],
  ['HDR+ Burst Photography Dataset', 'https://hdrplusdata.org/dataset.html', ['首页的示例照片，作者 Hasinoff 等人，画面未作修改', 'Sample photo on the start page, by Hasinoff et al., unmodified'], 'CC BY-SA 4.0', 'README.txt', 'sample'],
  ['Oklab', 'https://bottosson.github.io/posts/oklab/', ['感知色彩空间，作者 Björn Ottosson', 'Perceptual colour space by Björn Ottosson'], 'MIT / public domain', 'third-party-notices.txt'],
  ['Pin UI', 'https://github.com/shadcn-labs/Pin-UI', ['界面组件，作者 Rachit Thakur，已作修改', 'Interface components by Rachit Thakur, modified'], 'MIT', 'pin-ui.txt'],
  ['React · Zustand · Motion', 'https://react.dev', ['界面框架、状态与动画', 'Interface framework, state and motion'], 'MIT', 'interface.txt'],
  ['Lucide', 'https://lucide.dev', ['图标', 'Icons'], 'ISC', 'lucide.txt'],
  ['Depth Anything V2 Small', 'https://github.com/DepthAnything/Depth-Anything-V2', ['镜头虚化所用的深度模型，未作修改', 'Depth model behind lens blur, unmodified'], 'Apache-2.0', 'depth.txt'],
  ['ONNX Runtime Web', 'https://github.com/microsoft/onnxruntime', ['在浏览器里运行深度模型', 'Runs the depth model in the browser'], 'MIT', 'depth.txt'],
  ['jSquash', 'https://github.com/jamsinclair/jSquash', ['JPEG、WebP、AVIF、JPEG XL 编解码', 'JPEG, WebP, AVIF and JPEG XL codecs'], 'Apache-2.0 / BSD', 'codecs.txt'],
  ['LibRaw · libraw-wasm', 'https://github.com/ybouane/LibRaw-Wasm', ['相机 RAW 解码', 'Camera RAW decoding'], 'LGPL-2.1 / ISC', 'libraw.txt'],
  ['libheif-js', 'https://github.com/catdad-experiments/libheif-js', ['HEIC 解码', 'HEIC decoding'], 'LGPL-3.0', 'libheif.txt'],
  ['UTIF2 · pako', 'https://github.com/photopea/UTIF.js', ['TIFF 解码与 Deflate', 'TIFF decoding and Deflate'], 'MIT / Zlib', 'codecs.txt'],
];

function OpenSource() {
  const t = useT();
  return (
    <>
      <p className="lead">{t(['SOLBE Web 是自由软件。你可以使用、研究、修改和再分发它，条件是同样以 GPLv3 公开你的改动。', 'SOLBE Web is free software. You may use, study, change and share it, as long as you publish your changes under GPLv3 too.'])}</p>
      <ul className="links">
        <li><A href={SOURCE}>{t(['完整源代码', 'Complete source code'])}<Icon name="arrow" size={14} /></A></li>
        <li><A href="./licenses/GPL-3.0.txt">GNU GPL v3.0<Icon name="arrow" size={14} /></A></li>
        <li><A href="./licenses/CHANGELOG.txt">{t(['数据改动记录', 'Data change record'])}<Icon name="arrow" size={14} /></A></li>
      </ul>
      <h2>{t(['使用的开源项目', 'Open-source work used here'])}</h2>
      <div className="credits">
        {CREDITS.map(([n, href, use, lic, file, dir = 'licenses']) => <div key={n}><A href={href}>{n}</A><span>{t(use)}</span><A href={`./${dir}/${file}`}>{lic}</A></div>)}
      </div>
      <h2>{t(['对数据的改动', 'Changes to the data'])}</h2>
      <p>{t(['胶片与相纸数据取自 spektrafilm 0.3.3，网页版只去掉了空白字符，并为界面生成了简化的曲线缩略图。这些数据及由其计算的查找表继续采用 CC BY-SA 4.0。', 'Film and paper profiles come from spektrafilm 0.3.3. The web version only removes whitespace and derives small curve drawings for the interface. The profiles, and tables computed from them, stay under CC BY-SA 4.0.'])}</p>
      <p>{t(['Hanatos 光谱数据、部分滤镜曲线与底层科学数据的单独再分发条款尚未逐一获得确认，详见', 'Separate redistribution terms for the Hanatos data, some filter curves and underlying scientific datasets have not been individually confirmed. See the '])}<A href="./licenses/third-party-notices.txt">{t(['第三方声明', 'third-party notices'])}</A>{t(['。', '.'])}</p>
      <p>{t(['镜头虚化的光斑由 SOLBE 按哈苏 HC 镜头专利公开的光学结构（US 2012/0063011、US 2001/0050819、US 2002/0075570）光线追踪得出，不含厂商数据，比例与光圈为估计值。', 'Lens blur spots are ray traced by SOLBE from optical designs published in the patents US 2012/0063011, US 2001/0050819 and US 2002/0075570. No manufacturer data is included, and scale and aperture are estimates.'])}</p>
      <h2>{t(['商标', 'Trademarks'])}</h2>
      <p>{t(['Kodak、Portra、Ektachrome、Fujifilm、Velvia、Noritsu、Hasselblad、Tiffen 等名称与商标归各自所有者。此处仅用于说明所模拟的材料与设备。本项目与这些公司没有隶属、授权或背书关系，模拟结果也不代表其产品的实际表现。', 'Kodak, Portra, Ektachrome, Fujifilm, Velvia, Noritsu, Hasselblad, Tiffen and other names belong to their owners. They appear only to say which material or device is being simulated. This project is not affiliated with, licensed by or endorsed by these companies, and the results do not represent their products.'])}</p>
    </>
  );
}
function Privacy() {
  const t = useT();
  return (
    <>
      <p className="lead">{t(['照片不会离开你的设备。解码、渲染和导出全部在浏览器里完成，没有上传步骤，也没有接收照片的服务器。', 'Your photos never leave your device. Decoding, rendering and export all run in the browser. There is no upload and no server that receives pictures.'])}</p>
      <h2>{t(['我们不做的事', 'What we do not do'])}</h2>
      <p>{t(['没有账号、Cookie、广告、统计分析或第三方脚本。页面只加载本站自己的文件，不向其他网站发送数据。镜头虚化的深度模型也由本站提供，下载后在你的设备上运行。', 'No accounts, cookies, ads, analytics or third-party scripts. The page loads only its own files and sends nothing to other sites. The depth model for lens blur also comes from this site and runs on your device.'])}</p>
      <h2>{t(['保存在本机的内容', 'What is stored on your device'])}</h2>
      <p>{t(['浏览器的本地存储会保存：你的配方、上次的导出选项、参数深度和语言。照片本身不会保存，关闭页面即消失。清除本站数据即可全部删除。', 'Local storage keeps your recipes, last export options, panel depth and language. Photos are not stored and are gone when you close the page. Clearing this site’s data removes everything.'])}</p>
      <h2>{t(['照片里的信息', 'Information inside photos'])}</h2>
      <p>{t(['拍摄信息只在本机读取和显示。导出时默认保留相机与曝光信息，默认去除拍摄位置；两项都可以在导出窗口更改。', 'Shooting data is read and shown on your device only. Exports keep camera and exposure data by default and drop the location. You can change both in the export window.'])}</p>
      <h2>{t(['网站访问', 'Visiting the site'])}</h2>
      <p>{t(['与任何网站一样，托管服务商为了提供页面可能会短暂记录 IP 地址和请求时间，具体以其政策为准。', 'As with any website, the hosting provider may briefly log IP addresses and request times in order to serve the page, under its own policy.'])}</p>
      <p>{t(['有疑问请联系 ', 'Questions: '])}<A href={CONTACT}>www.qingtengstudio.com</A></p>
    </>
  );
}
function Terms() {
  const t = useT();
  return (
    <>
      <p className="lead">{t(['SOLBE Web 免费使用。你导入的照片和导出的成片，权利始终属于你。', 'SOLBE Web is free to use. Rights to the photos you open and the pictures you export stay with you.'])}</p>
      <h2>{t(['你的责任', 'Your responsibility'])}</h2>
      <p>{t(['请只处理你有权使用的照片，并遵守所在地关于肖像、隐私和版权的法律。', 'Only process photos you have the right to use, and follow the laws on likeness, privacy and copyright where you live.'])}</p>
      <h2>{t(['不提供担保', 'No warranty'])}</h2>
      <p>{t(['软件按「现状」提供。在法律允许的范围内，不对适用性或因使用造成的损失作出担保，详见 GPLv3 第 15 至 17 条。请保留原始照片，SOLBE 不会修改它们。', 'The software is provided “as is”. To the extent the law allows, there is no warranty of fitness and no liability for loss from its use. See GPLv3 sections 15 to 17. Keep your originals. SOLBE never changes them.'])}</p>
      <h2>{t(['模拟的性质', 'About the simulation'])}</h2>
      <p>{t(['画面由公开的光谱数据计算得出，用于创作，不适合作为色彩计量、司法或医疗依据。', 'Pictures are computed from published spectral data for creative use. They are not suitable for colour measurement, legal or medical purposes.'])}</p>
      <h2>{t(['代码与数据的许可', 'Licences for code and data'])}</h2>
      <p>{t(['代码采用 GPLv3，胶片数据采用 CC BY-SA 4.0。许可证与本页不一致时，以许可证为准。', 'The code is under GPLv3 and the film data under CC BY-SA 4.0. Where a licence and this page differ, the licence applies.'])}</p>
      <p>{t(['联系方式：', 'Contact: '])}<A href={CONTACT}>www.qingtengstudio.com</A></p>
    </>
  );
}

export function LegalPage({ page }: { page: Page }) {
  const t = useT();
  return (
    <main className="legal">
      <nav><a href="#/" className="tb"><Icon name="undo" size={15} />{t(['返回', 'Back'])}</a>{(Object.keys(PAGES) as Page[]).map((p) => <a key={p} href={`#/${p}`} aria-current={p === page ? 'page' : undefined}>{t(PAGES[p])}</a>)}</nav>
      <article><h1>{t(PAGES[page])}</h1>{page === 'open-source' ? <OpenSource /> : page === 'privacy' ? <Privacy /> : <Terms />}</article>
      <Footer />
    </main>
  );
}

export function Footer({ slim }: { slim?: boolean }) {
  const t = useT(), { lang, set } = useLang();
  return (
    <footer className="foot" data-slim={slim}>
      <span className="foot__who">{t(['联系我们', 'Contact'])} <A href={CONTACT}>www.qingtengstudio.com</A></span>
      <nav>{(Object.keys(PAGES) as Page[]).map((p) => <a key={p} href={`#/${p}`}>{t(PAGES[p])}</a>)}<A href={SOURCE}>{t(['源代码', 'Source'])}</A><button type="button" onClick={() => set(lang === 'zh' ? 'en' : 'zh')}>{lang === 'zh' ? 'English' : '中文'}</button></nav>
      {!slim && <small>{t(['非官方项目。胶片与设备名称归各自所有者，仅用于说明模拟对象。代码 GPLv3，胶片数据 CC BY-SA 4.0。', 'Unofficial project. Film and device names belong to their owners and only describe what is simulated. Code GPLv3, film data CC BY-SA 4.0.'])}</small>}
    </footer>
  );
}
