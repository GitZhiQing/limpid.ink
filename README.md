<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
  <img src="docs/brand/banner.svg" alt="Limpid.Ink · 至清的博客" width="100%">
</picture>

<p align="center">一处为文字而设的小站：给读者一张白纸，给自己一方书案。</p>

<p align="center">
  <a href="https://github.com/GitZhiQing/limpid.ink/releases"><img alt="Release" src="https://img.shields.io/github/v/release/GitZhiQing/limpid.ink?style=flat-square&color=292925&label=release"></a>
  <img alt="Node.js 22.12+ / 24" src="https://img.shields.io/badge/node-22.12%2B%20%7C%2024-292925?style=flat-square">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-1d4ed8?style=flat-square"></a>
</p>

## 阅读

纸白字黑，链接是蓝的。不设横幅，不弹窗，列表里只有日期与标题。

文章按年月、分类与标签归档，也可以搜。筛出的结果就是一个网址，可以原样递给旁人。代码、公式与图片都在服务端排好，不开脚本，也读得完整。

<p align="center">
  <img src="docs/brand/screens/home.png" alt="首页：白纸上一列日期与标题" width="49%">
  <img src="docs/brand/screens/article.png" alt="文章页：衬线标题、一行元信息与正文" width="49%">
</p>

## 写作

只写 Markdown。左侧是源稿，右侧是成稿，两边随段落同行。

停笔即存，旧稿不失；发布、撤回、删去，都还来得及反悔。图片粘进来便好。零碎的念头记在小记里，写下即是发出。

<p align="center">
  <img src="docs/brand/screens/editor.png" alt="后台的分栏视图：左侧 Markdown 源稿，右侧与前台一致的成稿" width="100%">
</p>

## 管理

所有文字都在一个 SQLite 文件里，图片在它旁边的目录。备份一键而成，逐个核对；恢复时先另起一份副本看过，再作替换。

## 开发

需要 Node.js 22.12+ 或 24。

```bash
npm ci
npm run setup && npm run db:migrate
npm run dev
```

打开 http://127.0.0.1:3000/admin 建一个账号，便可动笔。常用命令、目录与提交约定见[参与贡献](CONTRIBUTING.md)。

## 部署

推荐使用[发布的镜像](https://github.com/GitZhiQing/limpid.ink/pkgs/container/limpid.ink)，一个容器即可，服务器上无须构建。

```bash
git clone https://github.com/GitZhiQing/limpid.ink.git && cd limpid.ink
git checkout v<版本>
node deploy/init-secrets.mjs
cp deploy/compose.env.example deploy/compose.env   # 填 APP_URL；初次部署另设 LIMPID_INITIALIZE_DATABASE=1
docker compose --env-file deploy/compose.env -f compose.yaml up -d
```

启动后请即刻到 `/admin` 建好账号（此页先到先得），再把 `LIMPID_INITIALIZE_DATABASE` 改回 0。反向代理、升级与备份，详见[部署与运维](docs/deployment.md)。

## 文档

[部署与运维](docs/deployment.md) · [产品与视觉规格](docs/product-and-visual.md) · [技术与后台规格](docs/technical-and-admin.md) · [品牌规范](docs/brand/README.md)

## 许可

代码以 [MIT](LICENSE) 许可发布，字体为 SIL Open Font License 1.1。安全问题请依 [SECURITY.md](SECURITY.md) 私下告知。

<p align="center"><br><img src="docs/brand/icon.svg" alt="" width="40"></p>
