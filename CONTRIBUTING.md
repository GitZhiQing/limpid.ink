# 参与贡献

Limpid.Ink 是一个人维护的博客项目。欢迎提 Issue 报告问题或提想法，也欢迎 Pull Request；较大的改动请先开 Issue 讨论。

## 开发环境

需要 Node.js 22.12+ 或 24。

```bash
npm ci
npm run setup          # 生成 .env.local（含随机密钥）
npm run db:migrate
npm run dev            # http://127.0.0.1:3000，后台在 /admin
```

第一次打开 `/admin` 时创建作者账号。想和正式数据完全隔离时，用开发数据（`data/development/`）：

```bash
LOCAL_ADMIN_EMAIL=you@example.com LOCAL_ADMIN_PASSWORD=your-password npm run setup:dev
npm run preview:seed                            # 重建开发预览的完整测试数据（保留开发账号和有效登录）
npm run build:local && npm run preview:local    # 用生产构建在 127.0.0.1:3000 预览
```

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `npm run check` | 类型检查和全部单元测试，改了代码后提交前跑这一条 |
| `npm run test:e2e` | 完整浏览器测试，发版或改共享交互时跑；平时只跑受影响的 spec 文件 |
| `npm run db:generate` | 生成迁移草案；先核对快照与迁移记录，不能直接应用未经审查的差异 |
| `npm run db:migrate` | 应用迁移（生产环境不会自动迁移） |
| `npm run admin:reset` | 忘记密码时重设，并让所有设备退出 |
| `npm run backup:create` 等 | 备份与恢复，见[部署与运维](docs/deployment.md#7-备份与恢复的命令行) |
| `npm run fonts:vendor` | 重新生成 `public/fonts/` 的字体子集 |

测试只覆盖有回归风险的边界和关键流程，优先扩展现有用例，同一行为不重复写单元和浏览器测试。细节（运行范围、输出、临时文件、构建缓存、怎么写新测试）见 [AGENTS.md](AGENTS.md)。Pull Request 会自动跑类型检查和单元测试；浏览器测试比较慢，只运行受影响的文件，完整套件在发版时跑。

## 目录

```text
src/app/          页面与接口：(public) 前台、admin 后台、api
src/components/   前台与后台组件
src/server/       业务服务：文章、评论、小记、图片、备份、认证、Markdown 渲染；db/ 是表结构
src/lib/          前后端共用的类型、校验与工具
drizzle/          审查过的数据库迁移
tests/            Vitest 测试；e2e/ 是 Playwright 测试
scripts/          初始化、迁移、账号、备份、发版等命令行工具；brand/ 生成品牌资产和截图
deploy/           Dockerfile、compose、入口脚本、密钥初始化、配置样例与反向代理示例
docs/             规格、部署与发布文档、品牌规范
```

## 提交前

- 界面改动对照[产品与技术规格](docs/specification.md)，在桌面、390px、320px 三种宽度下检查。
- 修改表结构时同步更新 `src/server/db/schema.ts`，再用 `npm run db:generate` 生成迁移草案并审查 SQL、快照和 `drizzle/meta/_journal.json`。历史迁移已收拢为单一基线 `drizzle/0000_baseline.sql`，之后只追加增量迁移；v0.16.0 旧数据库由应用登记基线。不要改写已经发布的迁移；验证空库初始化和升级后，将新迁移与依赖它的代码一起提交。
- 行为变了，同步更新 [产品与技术规格](docs/specification.md)。README 中展示的界面有变化时，按[截图说明](scripts/brand/README.md#readme-截图)用独立演示库更新图片，不用真实站点数据。
- 提交信息遵循[约定式提交](https://www.conventionalcommits.org/zh-hans/v1.0.0/)，全部小写，描述和正文用简体中文，细则见 [AGENTS.md](AGENTS.md)。`npm ci` 会装好检查提交信息的钩子。

## 分支

项目只保留 `main` 一个长期分支。维护者的提交、推送和发版都直接在 `main` 上进行，不创建功能分支。

## 发版（维护者）

先提交并推送功能改动。预览和正式发版都要求当前分支为 `main`、工作区干净且 `HEAD` 与 `origin/main` 一致。

```bash
npm run release -- --dry-run    # 预览版本号、数据库迁移标记和提交列表
npm run release                 # 本地 npm run check → 改版本号 → 提交 → 打标签 → 推送
```

版本号按上次发版以来的提交推断：有 `feat` 升次版本号，只有 `fix` 等升修订号，有 `!` 升主版本号（1.0 之前升次版本号）。也可以直接指定，如 `npm run release -- 0.17.0`。

推送 `vX.Y.Z` 标签后，GitHub 上的 `test`（类型检查、单元测试、完整浏览器测试）与 `image`（amd64 与 arm64 镜像）并行执行，两者都通过后才合并标签并发布 Release。Release Notes 固定包含数据库迁移标记、升级提示、面向使用者变化、折叠的内部维护和部署信息。完整流程、失败重试和说明格式见 [发布流程](docs/release.md)。

## 许可

提交的代码以本仓库的 [MIT 许可](LICENSE) 发布。
