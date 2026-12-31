# 品牌资产生成器

`docs/brand/` 和 `src/app/` 里的字标、图标、横幅和分享图都由这里的脚本生成。所有文字已转成路径，不依赖字体，在 GitHub、浏览器和图片查看器里显示一致。

字体只在生成时需要，不进入项目依赖。这个目录有自己的 `package.json`，在这里单独安装（先在仓库根目录 `npm ci`，`sharp` 用的是项目里的那份）：

```bash
cd scripts/brand
npm install --no-package-lock
npm run build
```

版本已固定，重新生成的 SVG 与仓库里的逐字节相同。

生成结果在 `scripts/brand/out/`。确认无误后，按下表复制：

| 生成的文件 | 复制到 |
| --- | --- |
| `wordmark.svg`、`wordmark-dark.svg`、`icon.svg`、`icon-small.svg`、`icon-light.svg`、`icon-light-small.svg`、`icon-512.png`、`icon-light-512.png`、`banner.svg`、`banner-dark.svg`、`social-card.svg`、`social-card.png` | `docs/brand/` |
| `icon-small.svg` | `public/icons/favicon-dark.svg` |
| `icon-light-small.svg` | `public/icons/favicon-light.svg` |
| `favicon.ico` | `public/favicon.ico` |
| `apple-icon.png` | `src/app/apple-icon.png` |
| `social-card.png` | `src/app/(public)/opengraph-image.png` |

字体均为 SIL Open Font License 1.1：Geist / Geist Sans（字标与拉丁界面）、Noto Sans SC、Noto Sans、Noto Sans Mono。

## README 截图

`docs/brand/screens/` 里的截图来自一套演示数据，与 `data/` 和任何真实账号无关。在仓库根目录：

1. `npx tsx scripts/brand/demo.mts seed`：在 `.test-data/brand-demo/` 建演示库（6 篇文章、3 条小记、1 篇草稿）。
2. `npx tsx scripts/brand/demo.mts env`：输出 `DATABASE_PATH`、`AUTH_SECRET`、`APP_URL` 等。用这些环境变量和一份生产构建（`npm run build`，或 `npm run test:e2e` 留在 `node_modules/.cache/limpid-ink/builds/` 的构建，用 `LIMPID_DIST_DIR` 指过去）在 127.0.0.1:3200 启动 `next start`。
3. `npx tsx scripts/brand/screenshots.mts`：截取首页、文章页和编辑器的分栏视图，保存到 `docs/brand/screens/`。

截图为 2 倍分辨率，保存后用调色板 PNG 压缩（例如 sharp 的 `png({ palette: true })`）。演示库只在 `.test-data/` 里，可以随时删除。
