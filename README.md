# Limpid.Ink

至清的个人博客：一个以 Markdown 写作为核心、自带后台的单机全栈博客。前台借用早期互联网的文字秩序，安静、好读；后台是一套完整的写作与内容管理工具。

- **前台**：首页、归档（按时间、分类、多标签和关键词筛选）、小记信息流、关于页，以及文章页和 RSS、站点地图。服务端渲染，关闭 JavaScript 也能阅读。
- **后台**：Markdown 编辑器（分栏预览、自动保存、版本历史、冲突合并，可直接粘贴或拖入图片）、小记、媒体库、分类标签、站点设置，以及备份、数据检查、登录设备和操作记录。
- **存储**：一个 SQLite 文件加一个本地媒体目录。不需要额外的数据库、对象存储或缓存服务。

## 技术栈

Next.js 16（App Router）· React 19 · TypeScript · Tailwind CSS 4 · Drizzle ORM + better-sqlite3 · Better Auth · CodeMirror 6 · TanStack Query · remark / rehype / Shiki / KaTeX · sharp · Vitest · Playwright

## 本地运行

需要 Node.js 22.12+ 或 24。

```bash
npm ci

# 正式模式的本机配置：生成 .env.local（含随机 AUTH_SECRET，已被 Git 忽略）
npm run setup
npm run db:migrate
npm run admin:init      # 按提示创建唯一的博主账号
npm run dev             # http://127.0.0.1:3000，后台在 /admin
```

也可以用一套与正式数据完全隔离的开发数据（`data/development/`）：

```bash
LOCAL_ADMIN_EMAIL=you@example.com LOCAL_ADMIN_PASSWORD=your-password npm run setup:dev
npm run build:local     # 迁移开发库、确保开发账号存在，并构建
npm run preview:local   # 用生产构建在 127.0.0.1:3000 预览
```

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm test` | 单元与集成测试（Vitest，使用临时 SQLite） |
| `npm run test:e2e` | 浏览器测试（Playwright，针对独立的生产构建和测试库） |
| `npm run db:generate` | 根据 `src/server/db/schema.ts` 生成新的迁移 |
| `npm run db:migrate` | 应用迁移（生产环境不会自动迁移） |
| `npm run admin:reset` | 在服务器上重设博主密码，并撤销所有登录 |
| `npm run backup:create` | 完整备份数据库、全部媒体和有效配置，并逐一核对 |
| `npm run backup:verify -- --id <备份编号>` | 核对一份备份是否完好 |
| `npm run restore:stage -- --id <备份编号>` | 把备份恢复到一个独立目录，不覆盖现有数据 |
| `npm run restore:preview -- --id <恢复编号>` | 在本机预览恢复出的副本 |
| `npm run restore:plan -- --id <恢复编号>` | 输出切换与回滚步骤 |

备份相关命令加 `--local` 时作用于开发数据。不带参数运行 `tsx scripts/backup.ts` 可以看到完整说明。

## 部署

推荐用 Docker 单容器部署：数据库和媒体放在命名卷里，备份放在另一个卷里。

```bash
node deploy/init-secrets.mjs                 # 生成 deploy/secrets/ 下的密钥文件（已被 Git 忽略）
cp deploy/compose.env.example deploy/compose.env
# 编辑 deploy/compose.env：APP_URL 等；首次部署把 LIMPID_INITIALIZE_DATABASE 设为 1，之后改回 0
docker compose --env-file deploy/compose.env -f compose.yaml up -d --build

# 首次部署：创建唯一的博主账号（按提示输入邮箱和密码）
docker compose --env-file deploy/compose.env -f compose.yaml exec -it app node ops/admin.mjs init
```

如果已有 Caddy 负责 TLS，再叠加 `compose.caddy.yaml`，并参考 `deploy/Caddyfile.example`。

升级时：先备份，保留旧镜像；明确执行迁移后再启动新版本。不要对数据卷执行 `docker compose down -v` 或 `prune`。

## 目录

```text
src/app/            页面与接口（(public) 前台、admin 后台、api）
src/components/     前台与后台组件
src/server/         业务服务：文章、小记、媒体、备份、认证、Markdown 渲染
src/lib/            前后端共用的类型、校验与工具
drizzle/            已审查的数据库迁移
scripts/            初始化、迁移、账号、备份等命令行工具
tests/              Vitest 测试；tests/e2e/ 为 Playwright 测试
deploy/             容器入口、密钥初始化与反向代理示例
public/fonts/       自托管的 Noto 字体子集（OFL 许可）
docs/               产品与视觉规格、技术与后台规格、视觉原型、历史记录
```

## 文档

- [产品与视觉规格](docs/product-and-visual.md)：栏目、版式、组件状态、路由与交互验收。
- [技术与后台规格](docs/technical-and-admin.md)：数据模型、后台工作流、发布与版本、安全与部署。
- [视觉原型](docs/prototype/index.html)：前台的静态视觉基准，直接用浏览器打开。
- [历史记录](docs/archive/)：开工交接和界面审查记录。

## 许可

代码以 [MIT](LICENSE) 许可发布。`public/fonts/` 中的字体按 SIL Open Font License 1.1 授权，见同目录的 `*-OFL.txt`。
