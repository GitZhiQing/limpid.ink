<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
  <img src="docs/brand/banner.svg" alt="Limpid.Ink · 至清的博客" width="100%">
</picture>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-1d4ed8?style=flat-square"></a>
  <img alt="Node.js 22 / 24" src="https://img.shields.io/badge/node-22.12%2B%20%7C%2024-292925?style=flat-square">
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-292925?style=flat-square">
  <img alt="SQLite" src="https://img.shields.io/badge/storage-SQLite-292925?style=flat-square">
</p>

<p align="center"><b>长一点的文字放进文章，短一点的想法留在小记。</b></p>

Limpid.Ink 是一个以 Markdown 写作为核心、自带后台的单机博客。前台借用早期互联网的文字秩序：一张白纸，衬线字，蓝色链接，安静好读。后台是一套完整的写作与内容管理工具。所有内容都在 **一个 SQLite 文件和一个图片目录** 里，备份就是复制这两样东西。

<p align="center">
  <img src="docs/brand/screens/home.png" alt="首页" width="49%">
  <img src="docs/brand/screens/article.png" alt="文章页" width="49%">
</p>

## 特点

**读的人**
- 首页、归档、小记、关于四个栏目；文章页带代码高亮、数学公式和可放大的图片。
- 归档按时间、分类、多个标签和关键词筛选，筛选条件就在网址里，复制给别人打开就是同一个结果。
- 服务端渲染，关闭 JavaScript 也能完整阅读；提供 RSS 和站点地图。

**写的人**
- Markdown 源码编辑，编辑、分栏、预览三种视图，分栏两侧同步滚动，预览与公开页面使用相同的排版。
- 自动保存、完整版本历史、两个窗口同时编辑时的冲突合并；草稿永远不会出现在前台。
- 直接粘贴或拖入图片，原图保留，自动生成多种尺寸。
- 发布、撤回、删除都立即生效并可撤销；小记写下即发出；素材、分类标签、导入导出（Markdown 与配图）。

**维护的人**
- 一键完整备份（数据库在线快照 + 全部原图 + 有效配置），并逐个文件核对。
- 恢复先生成独立副本预览，确认后再切换，不会直接覆盖现在的站点。
- 数据完整性检查、登录设备管理、操作记录。
- Docker 单容器部署，只读根文件系统，非 root 运行；可接在已有的 Caddy 后面。

<p align="center">
  <img src="docs/brand/screens/editor.png" alt="后台的分栏视图：左边带样式的 Markdown 源码，右边与前台相同排版的预览" width="100%">
</p>

## 快速开始

需要 Node.js 22.12+ 或 24。

```bash
npm ci
npm run setup           # 生成 .env.local（含随机密钥，已被 Git 忽略）
npm run db:migrate
npm run dev             # http://127.0.0.1:3000，后台在 /admin
```

第一次打开 `/admin` 时会要求创建唯一的博主账号，创建后这个页面关闭，以后从登录页进入。

<details>
<summary>使用与正式数据完全隔离的开发数据</summary>

```bash
LOCAL_ADMIN_EMAIL=you@example.com LOCAL_ADMIN_PASSWORD=your-password npm run setup:dev
npm run build:local     # 迁移开发库（data/development/）、确保开发账号存在，并构建
npm run preview:local   # 用生产构建在 127.0.0.1:3000 预览
```

</details>

## 部署

推荐使用[发布的镜像](https://github.com/GitZhiQing/limpid.ink/pkgs/container/limpid.ink)（linux/amd64 与 linux/arm64），用 Docker 单容器部署：服务器上不用安装依赖、也不用构建。数据库和图片放在一个命名卷里，备份放在另一个卷里。

```bash
git clone https://github.com/GitZhiQing/limpid.ink.git && cd limpid.ink
git checkout v<版本>                               # compose 文件与镜像版本配套
node deploy/init-secrets.mjs                       # 生成 deploy/secrets/ 下的密钥文件（已被 Git 忽略）
cp deploy/compose.env.example deploy/compose.env   # LIMPID_IMAGE 已指向该版本的镜像；填写 APP_URL，首次部署把 LIMPID_INITIALIZE_DATABASE 设为 1，之后改回 0
docker compose --env-file deploy/compose.env -f compose.yaml pull
docker compose --env-file deploy/compose.env -f compose.yaml up -d
```

启动后在浏览器打开 `APP_URL` 下的 `/admin`，创建唯一的博主账号。服务器上没有 Node.js 时，也可以用镜像生成密钥，见[部署与运维](docs/deployment.md)。

> [!WARNING]
> 创建账号的页面先到先得：站点启动后、账号创建前，任何能访问到站点的人都可以抢先注册。请在启动后立即完成创建；如果被抢先，停掉应用，换一个空数据卷重新部署。

已有 Caddy 负责 TLS 时，再叠加 `compose.caddy.yaml`，并参考 `deploy/Caddyfile.example`。资源需求、数据卷位置、反向代理与 CDN、升级迁移、版本确认和搜索引擎收录见[部署与运维](docs/deployment.md)；确实需要在服务器上自己构建镜像时（至少 1 GB 内存），也在那里说明。

> [!IMPORTANT]
> 升级时先备份，再把 `LIMPID_IMAGE` 改成新版本号后 `pull`，旧镜像留着以便回滚；确认需要迁移时再显式执行。不要对数据卷执行 `docker compose down -v` 或 `prune`。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run check` | 类型检查加单元与集成测试（Vitest，使用临时 SQLite），提交前跑这一条 |
| `npm run typecheck` | 只做 TypeScript 类型检查 |
| `npm test` | 只跑单元与集成测试 |
| `npm run test:e2e` | 浏览器测试（Playwright，针对独立的生产构建和测试库；构建按源文件缓存） |
| `npm run db:generate` | 根据 `src/server/db/schema.ts` 生成新的迁移 |
| `npm run db:migrate` | 应用迁移（生产环境不会自动迁移） |
| `npm run admin:reset` | 忘记密码时在服务器上重设，并让所有设备退出登录（容器里是 `node ops/admin.mjs reset`） |
| `npm run backup:create` | 完整备份数据库、全部图片和有效配置，并逐个核对 |
| `npm run backup:verify -- --id <备份编号>` | 核对一份备份是否完好 |
| `npm run restore:stage -- --id <备份编号>` | 把备份恢复到一个独立目录，不覆盖现有数据 |
| `npm run restore:preview -- --id <恢复编号>` | 在本机预览恢复出的副本 |
| `npm run restore:plan -- --id <恢复编号>` | 输出切换与回滚步骤 |

备份相关命令加 `--local` 时作用于开发数据；`npx tsx scripts/backup.ts --help` 查看完整说明。

## 技术栈

Next.js 16（App Router）· React 19 · TypeScript · Tailwind CSS 4 · Drizzle ORM + better-sqlite3 · Better Auth · CodeMirror 6 · TanStack Query · remark / rehype / Shiki / KaTeX · sharp · Vitest · Playwright

<details>
<summary>目录结构</summary>

```text
src/app/            页面与接口（(public) 前台、admin 后台、api）
src/components/     前台与后台组件
src/server/         业务服务：文章、小记、媒体、备份、认证、Markdown 渲染
src/lib/            前后端共用的类型、校验与工具
drizzle/            已审查的数据库迁移
scripts/            初始化、迁移、账号、备份等命令行工具；scripts/brand/ 生成品牌资产
tests/              Vitest 测试；tests/e2e/ 为 Playwright 测试
deploy/             容器入口、密钥初始化与反向代理示例
public/fonts/       自托管的 Noto 字体子集（OFL 许可）
docs/               规格、部署文档与品牌规范
```

</details>

## 文档

- [产品与视觉规格](docs/product-and-visual.md)：栏目、版式、组件状态、路由与交互验收。
- [技术与后台规格](docs/technical-and-admin.md)：数据模型、后台工作流、发布与版本、安全与部署。
- [部署与运维](docs/deployment.md)：资源需求、配置项、反向代理、升级迁移与版本确认。
- [品牌规范](docs/brand/README.md)：字标、图标、色彩、字体与横幅。

## 参与

欢迎提 Issue 和 Pull Request，请先读 [CONTRIBUTING.md](CONTRIBUTING.md)。提交信息遵循[约定式提交](https://www.conventionalcommits.org/zh-hans/v1.0.0/)，全部小写、主体用简体中文。安全问题请按 [SECURITY.md](SECURITY.md) 私密报告。

## 许可

代码以 [MIT](LICENSE) 许可发布。`public/fonts/` 中的字体和字标使用的 Gelasio 均为 SIL Open Font License 1.1。

<p align="center"><br><img src="docs/brand/icon.svg" alt="" width="48"></p>
