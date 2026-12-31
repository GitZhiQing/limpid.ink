<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## 项目

Limpid.Ink 是单机部署的 Markdown 博客：Next.js App Router + SQLite。前台、后台、数据、接口和部署规则见 `docs/specification.md`，发版流程与 Release Notes 约定见 `docs/release.md`，改了行为要同步更新。界面文字、提交信息和文档用简体中文，代码注释用英文。

## 分支

这是一个个人项目，只使用 `main` 分支。所有提交、推送和发版都直接在 `main` 上进行，不创建功能分支。

## 测试

只在有真实回归风险时写测试，也不把“改一次就跑一次测试”当成固定流程。开发过程中先看改动风险，再选最小测试范围。

- 现有测试已经覆盖同一行为时，不重复新增；优先扩展现有用例，一个用例覆盖完整用户路径，而不是拆成多个只验证中间状态的用例。
- 纯文案、样式微调、配置和文档改动不加测试，也不需要跑测试；用预览或截图确认即可。界面行为只在依赖真实焦点、键盘、布局或浏览器事件时才用浏览器测试。
- 单元/集成测试证明数据规则、权限边界、迁移和并发冲突；同一行为不要在单元测试和浏览器测试各写一遍。
- 安全边界、数据可见性、并发/版本冲突和不可逆操作要测，覆盖关键边界即可，不排列组合。修复 bug 时先写一个最小回归用例并保留。

### 开发过程中什么时候运行

| 改动或阶段 | 运行什么 | 规则 |
| --- | --- | --- |
| 文档、文案、颜色、字号、间距、图标、样式微调 | 不跑测试 | 看预览或截图；不要因为“顺手”跑 `check` 或整套 E2E |
| 数据规则、服务、接口校验 | `npm run check -- tests/<相关>.test.ts` | 只跑直接相关的单元测试；需要确认连接处时再跑 `npm run typecheck` |
| 单个页面或交互 | `npx playwright test tests/e2e/<相关>.spec.ts` | 只跑受影响的 spec；同一 spec 不要因后续微调反复跑 |
| 全局布局、导航、主题、编辑器、认证等共享机制 | 迭代时跑 2–3 个直接受影响的 spec；整个机制完成后收尾跑一次 `npm run test:e2e` | 不要每调一次样式、文案或尺寸就重跑完整套件 |
| 准备提交 | `npm run check` | 每次提交前一次，确认类型检查和全部单元测试；迭代过程中不要反复跑 |
| 发版 | `npm run test:e2e` | 完整套件只在发版或共享机制收尾时运行一次 |

- **完整 E2E 一次就够**：一个阶段完成、准备提交/发版时跑一次。跑完后如果只做了样式、文案、文档等不影响测试契约的调整，不要重跑；只有改动涉及测试断言的尺寸、类名、键盘路径或数据行为时才重跑相关文件。
- **失败时只回跑最小范围**：先跑失败的那个测试文件；修好后只重跑它。不要因为一个用例失败就升级为完整套件。
- **测试文件自己的改动**：只重跑对应文件，不重跑整个套件。
- **提交前不重复验证**：`npm run check` 通过后，后续只改文档或样式就不再重跑；不要为了“保险”把同一套测试跑第二遍。
- **输出**：在编码 agent 里运行时（识别 `AI_AGENT`、`CLAUDECODE` 等环境变量，或设 `LIMPID_TEST_QUIET=1`），只打印失败的测试、它们的日志和汇总。设 `LIMPID_TEST_QUIET=0` 恢复逐条输出。
- **临时文件**：数据库、上传的图片、备份、截图都在系统临时目录的 `limpid-ink-tests/<时间>-<unit|e2e>-…/` 下，不进项目目录；超过一天的在下次运行时自动清理。浏览器测试开始时会打印这次的目录和服务地址；服务日志在其中的 `server.log`，截图在 `artifacts/`，失败的截图和 trace 在 `limpid-ink-tests/playwright-results/`。
- **构建**：浏览器测试用生产构建，放在 `node_modules/.cache/limpid-ink/builds/e2e-<源文件指纹>/`，源文件没变就直接复用，只保留最近两个。不要为了“重新构建”去删缓存：改了 `src/`、`public/`、配置或锁文件，指纹自然会变。`npm run build:local` 也用同样的方式，构建名为 `local-<指纹>`。
- **写新的浏览器测试**：先确认是否真的需要浏览器；能扩展现有 spec 就不新建。从 `tests/e2e/support.ts` 取服务地址 `origin`、登录 `session(context)`、建文章 `createArticle()`；不要写死端口，不要另写登录函数。截图用 `artifact("名字.png")`。
- **写新的单元测试**：只在数据规则或边界无法由已有测试证明时添加。需要文件或数据库时用 `scratch("名字")` 拿一个小目录（`tests/support/scratch.ts`）。各测试文件并行运行，彼此不能共用数据库或全局状态。

## 提交信息：约定式提交

本仓库的每个提交都遵循 [Conventional Commits 1.0.0](https://www.conventionalcommits.org/zh-hans/v1.0.0/)，**提交信息全部小写，主体使用简体中文**：

```text
<type>(<scope>): <描述>

[正文，可选：说明为什么改、改了什么]
```

- **全部小写**：提交信息里不出现任何大写字母。产品名、命令、文件名中的英文也写成小写，如 docker、github、sqlite、next、readme。
- **type**（必填）：`feat` 新功能，`fix` 修复，`docs` 文档，`style` 不影响逻辑的格式，`refactor` 重构，`perf` 性能，`test` 测试，`build` 构建与依赖，`ci` 持续集成，`chore` 其他杂项，`revert` 回滚。保留英文关键字，发版脚本据此推断版本号、分组更新说明。
- **scope**（可选）：改动所在的区域，如 `public`、`admin`、`editor`、`media`、`moments`、`maintenance`、`backup`、`auth`、`db`、`deploy`、`deps`、`release`。
- **描述**：简体中文，一句话说清做了什么，结尾不加句号，不超过 50 个字。
- **正文**：简体中文，说明为什么改、改了什么，与描述之间空一行。
- **不兼容改动**：在 type 或 scope 后加 `!`，正文第一段写明升级时需要的手动操作。需要手动迁移数据、修改配置或环境变量的改动都算。规范要求 `BREAKING CHANGE` 脚注必须大写，与全部小写冲突，因此不使用这个脚注，只用 `!`。
- **一次提交只做一件事**：功能和顺手的重构分开提交；数据库迁移和依赖它的代码放在同一个提交里。

示例：

```text
feat(media): 素材页改为图片网格
fix(public): 箭头链接的下划线连成一条
docs: 补充首次容器部署的说明
build(deps): 升级 next 到 16.5.2
feat(db)!: 图片目录移到数据库旁边

升级前需要手动把 data/uploads 移到 sqlite 文件所在的目录。
```
