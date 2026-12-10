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
feat(maintenance): 维护页拆成四个标签页
fix(public): 箭头链接的下划线连成一条
docs: 补充首次容器部署的说明
build(deps): 升级 next 到 16.5.2
feat(db)!: 图片目录移到数据库旁边

升级前需要手动把 data/uploads 移到 sqlite 文件所在的目录。
```
