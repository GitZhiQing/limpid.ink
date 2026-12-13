<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
  <img src="docs/brand/banner.svg" alt="Limpid.Ink · 至清的博客" width="100%">
</picture>

<p align="center">一个自己托管的 Markdown 博客：一张白纸给读者，一套顺手的后台给自己，全部内容在一个 SQLite 文件里。</p>

<p align="center">
  <a href="https://github.com/GitZhiQing/limpid.ink/releases"><img alt="Release" src="https://img.shields.io/github/v/release/GitZhiQing/limpid.ink?style=flat-square&color=292925&label=release"></a>
  <img alt="Node.js 22.12+ / 24" src="https://img.shields.io/badge/node-22.12%2B%20%7C%2024-292925?style=flat-square">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-1d4ed8?style=flat-square"></a>
</p>

<p align="center">
  <img src="docs/brand/screens/home.png" alt="首页：日期与标题组成的列表，白纸放在浅灰的桌面上" width="49%">
  <img src="docs/brand/screens/article.png" alt="文章页：衬线标题、一行元信息和正文" width="49%">
</p>

## 读起来

借用早期互联网的文字秩序：居中的白纸、衬线字、蓝色链接，没有横幅、卡片和侧栏广告。

- **四个栏目**：首页、归档、小记、关于。列表只有日期和标题。
- **归档**按月份、分类、多个标签和关键词筛选，条件都在网址里，复制给别人打开就是同一个结果。
- **正文**支持代码高亮、数学公式、图组和可缩放的大图查看，都在服务端渲染好；关掉 JavaScript 也能完整阅读。
- 提供 RSS 和站点地图；中文、西文和标点用自托管字体按需加载。

## 写起来

<p align="center">
  <img src="docs/brand/screens/editor.png" alt="后台的分栏视图：左边带样式的 Markdown 源码，右边与前台相同排版的预览" width="100%">
</p>

- **只写 Markdown**：编辑、分栏、预览三种视图，分栏两侧按段落同步滚动，预览就是公开页面的样子。选中文字浮出格式工具条，行首输入 `/` 插入图片、代码块、公式。
- **不用点保存**：停下手就自动保存，每次保存都是一个版本，可以比较、恢复；两个窗口同时改也不会互相覆盖。草稿永远不会出现在前台。
- **不弹确认框**：发布、撤回、删除都立即生效，提示条里随时“撤销”。
- **图片直接粘贴或拖进来**：原图保留，自动生成多种尺寸；分类、标签、网址都在标题下的一行里填，网址按标题自动生成拼音。
- **小记**写下就发出，“仅自己可见”代替草稿；后台的小记页就是前台的时间线。

## 管起来

- **一个 SQLite 文件加一个图片目录**：不需要数据库服务、缓存或对象存储。
- **完整备份**一键完成（数据库快照 + 全部原图 + 配置）并逐个文件核对；恢复先生成独立副本预览，确认后才切换。
- **数据检查、登录设备、操作记录**都在后台设置里。
- **Docker 单容器**：只读根文件系统、非 root 运行，可以接在已有的 Caddy 后面。

## 试一试

需要 Node.js 22.12+ 或 24。

```bash
git clone https://github.com/GitZhiQing/limpid.ink.git && cd limpid.ink
npm ci
npm run setup && npm run db:migrate
npm run dev        # 打开 http://127.0.0.1:3000/admin 创建博主账号
```

## 部署

用[发布的镜像](https://github.com/GitZhiQing/limpid.ink/pkgs/container/limpid.ink)（amd64 / arm64），服务器上不用装依赖、不用构建：

```bash
git clone https://github.com/GitZhiQing/limpid.ink.git && cd limpid.ink
git checkout v<版本>                                # compose 文件与镜像版本配套
node deploy/init-secrets.mjs                        # 生成 deploy/secrets/ 下的密钥
cp deploy/compose.env.example deploy/compose.env    # 填 APP_URL；首次部署 LIMPID_INITIALIZE_DATABASE=1
docker compose --env-file deploy/compose.env -f compose.yaml up -d
```

然后打开 `APP_URL/admin` 创建唯一的博主账号，再把 `LIMPID_INITIALIZE_DATABASE` 改回 `0`。

> [!WARNING]
> 创建账号的页面先到先得：启动后请立即完成。如果被别人抢先，停掉应用，换一个空的数据卷重新部署。

反向代理、数据卷位置、资源需求、升级与迁移、备份命令见[部署与运维](docs/deployment.md)。

## 文档

- [部署与运维](docs/deployment.md)：配置项、反向代理、升级迁移、备份与恢复
- [产品与视觉规格](docs/product-and-visual.md)：前台的版式、组件、路由与交互规则
- [技术与后台规格](docs/technical-and-admin.md)：架构、数据模型、后台、接口与安全
- [品牌规范](docs/brand/README.md)：字标、图标、色彩与字体
- [参与贡献](CONTRIBUTING.md)：开发环境、常用命令、目录与提交规范

用到的主要技术：Next.js · React · TypeScript · SQLite（Drizzle + better-sqlite3）· Better Auth · CodeMirror · remark / rehype · Shiki · KaTeX · sharp。

## 许可

代码以 [MIT](LICENSE) 许可发布；`public/fonts/` 中的 Noto 字体和字标用到的 Gelasio 为 SIL Open Font License 1.1。安全问题请按 [SECURITY.md](SECURITY.md) 私密报告。

<p align="center"><br><img src="docs/brand/icon.svg" alt="" width="40"></p>
