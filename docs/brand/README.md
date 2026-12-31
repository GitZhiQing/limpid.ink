# Limpid.Ink 品牌规范

<p align="center"><img src="wordmark.svg" alt="Limpid.Ink" width="360"></p>

Limpid.Ink 的界面是“编辑网格”：全宽背景、无衬线文字、发丝线与大留白，唯一的强调色是亮蓝。字标把站名里的句点画成一滴墨；图标沿用编辑网格的语言——方框缺一个角，蓝方块像放大的句点落在开口处。字标和图标是固定的品牌资产，不随界面字号或组件变化。

> **Limpid**（清澈）+ **Ink**（墨水）：至清。句点那一滴墨，是“清”与“墨”相遇的地方。

## 字标

<table>
<tr>
<td align="center" width="50%"><img src="wordmark.svg" alt="浅色背景用字标" width="280"><br><sub>浅色背景 · <code>wordmark.svg</code></sub></td>
<td align="center" width="50%" bgcolor="#1c1c1a"><img src="wordmark-dark.svg" alt="深色背景用字标" width="280"><br><sub>深色背景 · <code>wordmark-dark.svg</code></sub></td>
</tr>
</table>

- **字体**：Geist SemiBold（SIL OFL 1.1），与界面拉丁字体同源；所有文字已转为路径，任何环境下显示一致。
- **墨滴**：替换原本的句点，坐在基线上，左右与字母的间距相等。墨滴始终是亮蓝，字母始终是墨色；深色背景使用更亮的蓝色。
- **字距**：整体收紧 3.5%，与界面展示标题一致。
- **写法**：文字中始终写作 `Limpid.Ink`——大写 L 与 I，中间是英文句点，不加空格。不写作 Limpid Ink、LimpidInk、limpid.ink（域名除外）。
- **留白**：字标四周至少留出一个墨滴直径的空白；最小显示宽度 96px。

**不要**：改变字母或墨滴的颜色、给墨滴换成别的形状、拉伸或倾斜、加阴影描边或渐变、把字标放在照片或花纹上。

## 图标

<table>
<tr>
<td align="center"><img src="icon-light.svg" alt="浅色模式大尺寸图标" width="112"><br><sub>浅色 · <code>icon-light.svg</code> / <code>icon-light-512.png</code></sub></td>
<td align="center"><img src="icon-light-small.svg" alt="浅色模式小尺寸图标" width="56"><br><sub>浅色 · <code>icon-light-small.svg</code></sub></td>
<td align="center"><img src="icon.svg" alt="深色模式大尺寸图标" width="112"><br><sub>深色 · <code>icon.svg</code> / <code>icon-512.png</code></sub></td>
<td align="center"><img src="icon-small.svg" alt="深色模式小尺寸图标" width="56"><br><sub>深色 · <code>icon-small.svg</code></sub></td>
</tr>
</table>

- **两套配色**：浅色模式用 `#f5f5f5` 底、`#0a0a0a` 方框和 `#0a7aff` 方块；深色模式用 `#0a0a0a` 底、`#f5f5f5` 方框和 `#5aa5ff` 方块。两者结构完全一致：方框在右下角断开，蓝方块落在断角外；方框由一条连续路径勾出，三个直角保持连贯。
- **大尺寸**（64px 以上：应用图标、Apple 触控图标、社交头像）：以上两套结构的大尺寸版本。
- **小尺寸**（16–48px：浏览器标签页）：同样的断角结构，框线与蓝方块加粗放大，在浅色和深色标签栏上都能分辨。
- **不要**：补全断角、改变方块颜色、把框线拆成几段矩形，或给图标加圆角、阴影与渐变。
- **站点使用**：浏览器标签页图标由 `src/app/layout.tsx` 按主题选择 `public/icons/favicon-light.svg` 或 `favicon-dark.svg`（`public/favicon.ico` 为 16/32/48 回退），切换主题时同步替换；后台侧栏内联同一个断角图标，颜色由主题变量决定；`src/app/apple-icon.png`（180×180）使用深色底。

## 色彩

只用站点已有的颜色，品牌不新增颜色。

| 用途 | 浅色 | 深色 |
| --- | --- | --- |
| 页面背景 | `#ffffff` | `#0a0a0a` |
| 表面 | `#f5f5f5` | `#141414` |
| 正文与字标字母 | `#0a0a0a` | `#f5f5f5` |
| 次要文字 | `#737373` | `#a3a3a3` |
| 分隔线 | `#e5e5e5` | `#262626` |
| 亮蓝（链接、焦点、墨滴） | `#0a7aff` | `#5aa5ff` |
| 主按钮填充 | `#0a6fe8` | `#0a6fe8` |

前台只使用中性色和亮蓝；后台的绿、琥珀、红只用于状态、错误和危险操作，不属于品牌色。站点和 README 都支持浅色与深色，深色不是简单反色。

## 字体

| 用途 | 字体 |
| --- | --- |
| 字标 | Geist SemiBold（已转为路径） |
| 拉丁界面与展示标题 | Geist（自托管，400–700） |
| 中文标题、正文、导航与说明 | Noto Sans SC（`Limpid Sans SC`，自托管） |
| 代码、日期 | Geist Mono → Noto Sans Mono |

站点字体在 `public/fonts/`，均为 SIL OFL 1.1。界面不再使用衬线字体；中文全角标点由 `Limpid Punct Sans` 单独处理。

## 横幅与分享图

<img src="banner.svg" alt="README 横幅" width="100%">

- **横幅**（`banner.svg` / `banner-dark.svg`，1280×360）：全宽编辑网格，顶部一行是字标与四个栏目，下面一条细线，再往下是“至清的博客”和一句介绍。不再使用纸张或桌面背景。
- **分享图**（`social-card.png`，1200×630）：同样的全宽网格，更大的无衬线字，内容垂直居中，缩成缩略图也能看清。站点通过 `src/app/(public)/opengraph-image.png` 用作所有前台页面的分享图。

## 语气

- 安静、克制、具体。说清楚做了什么，不用感叹号和营销词。
- 题记：**问渠那得清如许？为有源头活水来。**（朱熹《观书有感》）。站名里的“清”从这里来：水清，是因为一直有活水流进来。
- 副标题：**至清的博客。**

## 文件一览

| 文件 | 尺寸 | 用途 |
| --- | --- | --- |
| `wordmark.svg` / `wordmark-dark.svg` | 矢量 | 字标，浅色 / 深色背景 |
| `icon-light.svg` / `icon-light-512.png` | 512×512 | 浅色模式大尺寸图标 |
| `icon-light-small.svg` | 64×64 | 浅色模式小尺寸图标（浅色 favicon 的来源） |
| `icon.svg` / `icon-512.png` | 512×512 | 深色模式大尺寸图标 |
| `icon-small.svg` | 64×64 | 深色模式小尺寸图标（深色 favicon 的来源） |
| `banner.svg` / `banner-dark.svg` | 1280×360 | README 横幅 |
| `social-card.svg` / `social-card.png` | 1200×630 | 社交分享图 |
| `screens/*.png` | 2560 宽 | README 截图（演示数据） |

全部资产由 `scripts/brand/` 中的脚本生成，重新生成的方法见 [scripts/brand/README.md](../../scripts/brand/README.md)。
