<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## 提交信息：约定式提交

本仓库的每个提交都遵循 [Conventional Commits 1.0.0](https://www.conventionalcommits.org/zh-hans/v1.0.0/)：

```text
<type>(<scope>): <description>

[正文，可选：说明为什么改、改了什么]

[脚注，可选：BREAKING CHANGE: …、Refs: …]
```

- **type**（必填，小写）：`feat` 新功能，`fix` 修复，`docs` 文档，`style` 不影响逻辑的格式，`refactor` 重构，`perf` 性能，`test` 测试，`build` 构建与依赖，`ci` 持续集成，`chore` 其他杂项，`revert` 回滚。
- **scope**（可选，小写）：改动所在的区域，如 `public`、`admin`、`editor`、`media`、`moments`、`maintenance`、`backup`、`auth`、`db`、`deploy`、`deps`。
- **description**：英文，祈使语气，首字母小写，结尾不加句号，不超过 72 个字符。
- **不兼容改动**：在 type 或 scope 后加 `!`，并在脚注写 `BREAKING CHANGE: <说明>`。需要手动迁移数据、修改配置或环境变量的改动都算。
- **一次提交只做一件事**：功能和顺手的重构分开提交；数据库迁移和依赖它的代码放在同一个提交里。

示例：

```text
feat(maintenance): split the page into four tabs
fix(public): underline arrow links as one continuous line
docs: describe first-time container deployment
build(deps): bump next to 16.5.2
feat(db)!: store media under the database directory

BREAKING CHANGE: move data/uploads next to the SQLite file before upgrading.
```
