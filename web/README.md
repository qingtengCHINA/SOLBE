# SOLBE Web

在浏览器里按光谱模拟胶片：曝光、显影、印相、扫描。照片只在本机处理，不上传。

移植自 shibten 的 [SOLBE iOS](https://github.com/shibten/SOLBE)，引擎源自 Andrea Volpato 的 [spektrafilm 0.3.3](https://github.com/andreavolpato/spektrafilm)。联系方式：<https://www.qingtengstudio.com>

## 运行

需要 Node 22 或更新版本。

```sh
cd web
npm install
npm run dev      # 开发
npm run build    # 输出到 dist/
npm run preview  # 本地查看构建结果
```

`dist/` 是纯静态文件，可以放在任意静态托管上，也可以放在子目录。`vercel.json` 与 `public/_headers` 提供了安全响应头（Vercel、Cloudflare Pages 和 Netlify 可直接使用）。浏览器需要支持 WebGL2 与浮点渲染目标。

## 功能

- **五步流程**：原片、胶片、效果、印相、扫描。每步分基础、进阶、专家三级，参数由 `src/app/schema.ts` 统一描述。
- **20 种胶片、8 种相纸、4 种扫描仪**，以及 8 个一键风格。胶片栏用你自己的照片生成缩略图。
- **查看**：缩放平移、100% 实时细节、1:1 放大镜、分屏对比、按住看原片、直方图。
- **配方**：撤销重做、本机保存、JSON 导入导出。

### 导入

JPEG、PNG（8/16-bit）、TIFF（8/16/32-bit）、HEIC、WebP、AVIF、JPEG XL、BMP、GIF，以及 LibRaw 支持的相机 RAW 与 DNG。

### 导出

| 格式 | 位深 | 无损 | 说明 |
| --- | --- | --- | --- |
| TIFF | 8 / 16 / 32 浮点 | 是 | 32 位浮点为线性光 |
| PNG | 8 / 16 | 是 | |
| OpenEXR | Half / Float | 是 | 线性光 |
| BMP | 8 | 是 | 仅 sRGB |
| WebP | 8 | 可选 | |
| AVIF | 8 / 10 / 12 | 可选 | 不写入拍摄信息 |
| JPEG XL | 8 | 可选 | 仅 sRGB |
| JPEG | 8 | 否 | |

「无损」指文件完整保存引擎在所选位深下算出的像素。

## 与 iOS 版的差别

- 没有镜头虚化。它依赖仅限非商业研究的 Depth Pro 2 权重，不适合随网页分发。
- 颗粒使用逐像素统计模型，不像 iOS 导出那样逐个放置染料云。
- 不导出 HEIC，因为编码涉及专利许可。

## 测试

```sh
npm test                                              # 引擎基准、编解码、参数表
npm run build && node tests/browser/ui.mjs            # 真实界面（需要 Playwright 与 Chromium）
node tests/browser/run.mjs 'gpu?part=reference'       # GPU 与双精度参考对比，另有 tiles print、tiles scan
node tests/browser/run.mjs 'codec?part=export'        # 导出往返，另有 files
```

## 许可

代码采用 [GPLv3](../LICENSE)。胶片与相纸数据及由其计算的查找表采用 [CC BY-SA 4.0](../SPEKTRAFILM_LICENSE.txt)。其他来源见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。

非官方项目。胶片与设备名称归各自所有者，仅用于说明模拟对象。
