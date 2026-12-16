# Limpid.Ink 品牌规范

<p align="center"><img src="wordmark.svg" alt="Limpid.Ink" width="360"></p>

Limpid.Ink 的品牌不另起一套视觉语言：它就是站点本身的样子。一张白纸放在浅灰的桌面上，墨色的文字与衬线标题，唯一的强调色是链接蓝。品牌只多做了一件事——把站名里的句点画成一滴墨。

> **Limpid**（清澈）+ **Ink**（墨水）：至清。句点那一滴墨，是“清”与“墨”相遇的地方。

## 字标

<table>
<tr>
<td align="center" width="50%"><img src="wordmark.svg" alt="浅色背景用字标" width="280"><br><sub>浅色背景 · <code>wordmark.svg</code></sub></td>
<td align="center" width="50%" bgcolor="#1c1c1a"><img src="wordmark-dark.svg" alt="深色背景用字标" width="280"><br><sub>深色背景 · <code>wordmark-dark.svg</code></sub></td>
</tr>
</table>

- **字体**：Gelasio Regular（SIL OFL 1.1）。它与 Georgia 的字形度量一致，与站点标题的衬线气质相通；所有文字已转为路径，任何环境下显示一致。
- **墨滴**：替换原本的句点，坐在基线上，左右与字母的间距相等。墨滴始终是链接蓝，字母始终是墨色。
- **字距**：整体收紧 1.2%，与站点 `letter-spacing: -.35px` 一致。
- **写法**：文字中始终写作 `Limpid.Ink`——大写 L 与 I，中间是英文句点，不加空格。不写作 Limpid Ink、LimpidInk、limpid.ink（域名除外）。
- **留白**：字标四周至少留出一个墨滴直径的空白；最小显示宽度 96px。

**不要**：改变字母或墨滴的颜色、给墨滴换成别的形状、拉伸或倾斜、加阴影描边或渐变、把字标放在照片或花纹上。

## 图标

<table>
<tr>
<td align="center"><img src="icon.svg" alt="大尺寸图标" width="128"><br><sub>大尺寸 · <code>icon.svg</code> / <code>icon-512.png</code></sub></td>
<td align="center"><img src="icon-small.svg" alt="小尺寸图标" width="64"><br><sub>小尺寸 · <code>icon-small.svg</code></sub></td>
</tr>
</table>

- **大尺寸**（64px 以上：应用图标、Apple 触控图标、社交头像）：浅灰底上的一张纸，纸上是衬线大写 L 与墨滴。
- **小尺寸**（16–48px：浏览器标签页）：去掉纸张，换成加粗的 L 和放大的墨滴，外加一圈细框，在浅色和深色标签栏上都能分辨。
- 站点通过 Next.js 的文件约定自动使用：`src/app/favicon.ico`（16/32/48）、`src/app/icon.svg`、`src/app/apple-icon.png`（180×180）。

## 色彩

只用站点已有的颜色，品牌不新增颜色。

| 用途 | 颜色 | 说明 |
| --- | --- | --- |
| 纸面 | `#ffffff` | 内容所在的纸 |
| 桌面 | `#e6e6e6` | 纸面外围 |
| 墨色 | `#292925` | 正文与字标字母，略带暖意的黑 |
| 次要文字 | `#77766e` | 说明、日期、导航 |
| 细线 | `#d9d7cf` | 分隔线 |
| 链接蓝 | `#1d4ed8` | 链接与墨滴，唯一的强调色 |

深色背景（仅用于 README 等外部场合，站点本身没有深色模式）：桌面 `#1c1c1a`、纸面 `#262624`、墨色 `#ecebe6`、次要文字 `#a3a29a`、细线 `#3d3c38`、墨滴 `#7aa2ff`。

## 字体

| 用途 | 字体 |
| --- | --- |
| 字标 | Gelasio（已转为路径） |
| 博客标题（页头站名、后台侧栏与登录页站名） | Noto Serif SC（常规 400，页头 18px） |
| 栏目标题（首页、归档、小记、关于）与文章页文章标题（含编辑器分栏与预览标题） | Georgia → Noto Serif SC |
| 首页与归档列表标题、正文与小标题、界面、导航、说明 | Arial → Noto Sans SC |
| 代码、日期 | Noto Sans Mono |

站点自托管的 Noto 字体子集位于 `public/fonts/`，均为 SIL OFL 1.1。

## 横幅与分享图

<img src="banner.svg" alt="README 横幅" width="100%">

- **横幅**（`banner.svg` / `banner-dark.svg`，1280×360）：灰色桌面上的一张纸，纸的顶部就是站点的页头——字标在左、栏目在右、下面一条细线，再往下是“至清的博客”和一句介绍。纸张从底边延伸出去，像一页还没读完的纸。用于 README 和仓库介绍。
- **分享图**（`social-card.png`，1200×630）：同样的纸面，更大的字，内容在纸上垂直居中，缩成缩略图也能看清。站点通过 `src/app/(public)/opengraph-image.png` 用作所有前台页面的分享图。

## 语气

- 安静、克制、具体。说清楚做了什么，不用感叹号和营销词。
- 题记：**问渠那得清如许？为有源头活水来。**（朱熹《观书有感》）。站名里的“清”从这里来：水清，是因为一直有活水流进来。
- 副标题：**至清的博客。**

## 文件一览

| 文件 | 尺寸 | 用途 |
| --- | --- | --- |
| `wordmark.svg` / `wordmark-dark.svg` | 矢量 | 字标，浅色 / 深色背景 |
| `icon.svg` / `icon-512.png` | 512×512 | 大尺寸图标 |
| `icon-small.svg` | 64×64 | 小尺寸图标（favicon 的来源） |
| `banner.svg` / `banner-dark.svg` | 1280×360 | README 横幅 |
| `social-card.svg` / `social-card.png` | 1200×630 | 社交分享图 |
| `screens/*.png` | 2560 宽 | README 截图（演示数据） |

全部资产由 `scripts/brand/` 中的脚本生成，重新生成的方法见 [scripts/brand/README.md](../../scripts/brand/README.md)。
