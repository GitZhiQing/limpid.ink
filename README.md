<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
  <img src="docs/brand/banner.svg" alt="Limpid.Ink · 至清的博客" width="100%">
</picture>

<p align="center">一个自托管的个人博客，用 Markdown 写作，数据留在自己的服务器上。</p>

<p align="center">
  <a href="https://github.com/GitZhiQing/limpid.ink/releases"><img alt="Release" src="https://img.shields.io/github/v/release/GitZhiQing/limpid.ink?style=flat-square&color=292925&label=release"></a>
  <img alt="Node.js 22.12+ / 24" src="https://img.shields.io/badge/node-22.12%2B%20%7C%2024-292925?style=flat-square">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-1d4ed8?style=flat-square"></a>
</p>

## 阅读

页面按纸张的样子排版，白底黑字，链接是蓝色。首页列出置顶和最近的文章，归档可以按月份、分类、标签和关键词查找旧文。也可以用 RSS 订阅。

<p align="center">
  <img src="docs/brand/screens/home.png" alt="首页" width="49%">
  <img src="docs/brand/screens/article.png" alt="文章页" width="49%">
</p>

## 写作

长些的写成文章，零碎的记作小记。写文章时可以专注写作，也可以分栏对照 Markdown 和预览。

草稿自动保存。修改已发布的文章时，读者看到的仍是上一版，直到你点「更新公开版」。

<p align="center">
  <img src="docs/brand/screens/editor.png" alt="后台编辑器：左边是 Markdown，右边是预览" width="100%">
</p>

## 评论

评论默认关闭。全站开关在后台「设置 → 基本信息」，单篇开关在文章编辑器右上角的「⋯」菜单里。关闭评论会保留已有留言。

读者无需注册就能评论和回复，支持基础 Markdown 排版，不支持图片、文件或链接。评论默认公开，也可以选「仅博主可见」。只要保留本站 Cookie，发表后仍可在原浏览器里切换可见性。

博主可以在后台「评论」里按状态筛选评论，置顶、隐藏或删除其中的留言。

## 管理

后台可以管理分类、标签和图片，查看写作日历。按需开启网站访问统计后，还能查看每天的浏览量和热门文章。

文章、小记、评论和设置保存在一个 SQLite 文件里，图片单独存放。要迁移整个站点，请在「设置 → 数据管理」选择「立即备份」。仅导出 Markdown 不包含小记、评论和站点设置。

## 开发

使用 Next.js App Router、TypeScript 和 SQLite。需要 Node.js 22（22.12.0 起）或 24，在项目根目录运行：

```bash
npm ci
npm run setup && npm run db:migrate
npm run dev
```

打开 http://127.0.0.1:3000/admin 创建账号后即可开始写作。更多命令见[参与贡献](CONTRIBUTING.md)。

## 部署

使用[预构建镜像](https://github.com/GitZhiQing/limpid.ink/pkgs/container/limpid.ink)，一个容器就能运行，支持 `linux/amd64` 和 `linux/arm64`。

**首次部署**以 `v0.11.1` 为例。可将标签替换为[发布页](https://github.com/GitZhiQing/limpid.ink/releases)上的其他版本。服务器没有 Node.js 时，可用[镜像生成密钥](docs/deployment.md#4-首次启动)，替代下面的 `node` 命令。

```bash
git clone --branch v0.11.1 https://github.com/GitZhiQing/limpid.ink.git
cd limpid.ink
node deploy/init-secrets.mjs
cp deploy/compose.env.example deploy/compose.env
```

在 `deploy/compose.env` 中把 `APP_URL` 填为博客的实际访问地址。仅在首次使用空数据卷时，将 `LIMPID_INITIALIZE_DATABASE` 设为 `1`，然后启动：

```bash
docker compose --env-file deploy/compose.env -f compose.yaml up -d
```

启动后立即打开 `/admin` 创建唯一的博主账号，再把 `LIMPID_INITIALIZE_DATABASE` 改回 `0`。

**升级已有站点**前请先做完整备份。`v0.11.0` 新增了评论表，从更早的版本升级需要[迁移数据库](docs/deployment.md#6-升级与迁移)。从 `v0.11.0` 升到 `v0.11.1` 无需再次迁移。

## 文档

[部署与运维](docs/deployment.md) · [产品与视觉规格](docs/product-and-visual.md) · [技术与后台规格](docs/technical-and-admin.md) · [品牌规范](docs/brand/README.md)

## 许可

代码以 [MIT](LICENSE) 许可发布，字体为 SIL Open Font License 1.1。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

<p align="center"><br><img src="docs/brand/icon.svg" alt="" width="40"></p>
