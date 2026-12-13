<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
  <img src="docs/brand/banner.svg" alt="Limpid.Ink · 至清的博客" width="100%">
</picture>

<p align="center">一个自托管的 Markdown 博客。</p>

<p align="center">
  <a href="https://github.com/GitZhiQing/limpid.ink/releases"><img alt="Release" src="https://img.shields.io/github/v/release/GitZhiQing/limpid.ink?style=flat-square&color=292925&label=release"></a>
  <img alt="Node.js 22.12+ / 24" src="https://img.shields.io/badge/node-22.12%2B%20%7C%2024-292925?style=flat-square">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-1d4ed8?style=flat-square"></a>
</p>

## 阅读

页面按纸张的样子排版，白底黑字，链接是蓝色。尽量少些装饰，让文字本身清楚好读。

<p align="center">
  <img src="docs/brand/screens/home.png" alt="首页" width="49%">
  <img src="docs/brand/screens/article.png" alt="文章页" width="49%">
</p>

## 写作

在后台写 Markdown，一边写一边看排好的样子。长些的写成文章，零碎的记作小记。

<p align="center">
  <img src="docs/brand/screens/editor.png" alt="后台编辑器：左边是 Markdown，右边是预览" width="100%">
</p>

## 管理

内容都在一个 SQLite 文件和一个图片目录里，备份、迁移只需照看这两样。

## 开发

需要 Node.js 22.12+ 或 24。

```bash
npm ci
npm run setup && npm run db:migrate
npm run dev
```

打开 http://127.0.0.1:3000/admin 创建账号后即可开始写作。更多命令见[参与贡献](CONTRIBUTING.md)。

## 部署

使用[发布的镜像](https://github.com/GitZhiQing/limpid.ink/pkgs/container/limpid.ink)，单个容器运行。

```bash
git clone https://github.com/GitZhiQing/limpid.ink.git && cd limpid.ink
git checkout v<版本>
node deploy/init-secrets.mjs
cp deploy/compose.env.example deploy/compose.env   # 填 APP_URL；初次部署另设 LIMPID_INITIALIZE_DATABASE=1
docker compose --env-file deploy/compose.env -f compose.yaml up -d
```

启动后尽快到 `/admin` 创建账号（先到先得），再把 `LIMPID_INITIALIZE_DATABASE` 改回 0。反向代理、升级与备份见[部署与运维](docs/deployment.md)。

## 文档

[部署与运维](docs/deployment.md) · [产品与视觉规格](docs/product-and-visual.md) · [技术与后台规格](docs/technical-and-admin.md) · [品牌规范](docs/brand/README.md)

## 许可

代码以 [MIT](LICENSE) 许可发布，字体为 SIL Open Font License 1.1。安全问题请按 [SECURITY.md](SECURITY.md) 私下报告。

<p align="center"><br><img src="docs/brand/icon.svg" alt="" width="40"></p>
