# 发布流程

写给维护者和自动化 agent。发版由 `main` 上的提交、版本标签 `vX.Y.Z` 和 GitHub Actions 完成；提交信息和 Release Notes 的约定尽量稳定、短小，人和 agent 都能直接读懂下一步做什么。

## 触发方式

- **日常提交**：直接在 `main` 上开发和提交，推送不触发 CI。本地按 [AGENTS.md](../AGENTS.md) 的范围运行检查；`pull_request` 和手动触发的 [CI](../.github/workflows/ci.yml) 只跑 `npm run check`（类型检查 + 单元测试）。
- **发版**：推送 `vX.Y.Z` 标签触发 [Release](../.github/workflows/release.yml)。标签由 `npm run release` 创建并推送，不要手工跳过版本和配置更新。

## 本地发版

先提交并推送功能改动，要求当前分支是 `main`、工作区干净且 `HEAD` 与 `origin/main` 一致。

```bash
npm run release -- --dry-run    # 预览上次标签、下一个版本、是否涉及数据库迁移和提交列表
npm run release                 # npm run check → 改版本号/配置样例 → 提交 → 打标签 → 推送
npm run release -- 0.17.0       # 指定版本号
npm run release -- --with-e2e   # 可选：打标签前在本地再跑一次完整浏览器测试
```

本地默认只跑 `npm run check`（约一分钟）；完整浏览器测试由 Release workflow 执行一次，避免本地和 CI 重复跑同一套用例。

`npm run release` 会同步更新三处版本：

- `package.json` 和 `package-lock.json`；
- `deploy/compose.env.example` 里固定的 `LIMPID_IMAGE` 版本；
- 提交 `chore(release): 发布 vX.Y.Z` 和附注标签 `vX.Y.Z`。

版本号按上次发版以来的 [约定式提交](../AGENTS.md) 推断：有 `!` 升主版本（1.0 之前升次版本），有 `feat` 升次版本，其余升修订号。

## GitHub Actions 结构

Release workflow 只有三个逻辑阶段，结构保持简单：

| Job | 何时运行 | 做什么 |
| --- | --- | --- |
| `test` | 与 `image` 并行 | 校验标签与 `package.json` 一致；`npm run check`；安装 Chromium 并跑完整 `npm run test:e2e`；失败时上传 Playwright 结果 |
| `image` | 与 `test` 并行 | 在原生 `linux/amd64` 和 `linux/arm64` runner 上构建 `deploy/Dockerfile`，按 digest 推送镜像并上传 digest |
| `publish` | 等待 `test` 和 `image` 都成功 | 合并双架构 digest，推送版本、次版本和 `latest` 标签；用 `node scripts/release-notes.mjs` 生成说明并创建 GitHub Release |

`test` 和 `image` 并行是为了缩短发布等待时间；任何一边失败，`publish` 都不会运行，也就不会产生带版本号的镜像标签或 Release。Docker 构建阶段不再重复类型检查，类型检查由 `test` 负责。

## Release Notes 约定

`scripts/release-notes.mjs` 不依赖第三方包，发布任务不需要 `npm ci`。本地也可以预览：

```bash
node scripts/release-notes.mjs v0.16.0
```

输出结构固定：

1. `## 升级提示`：第一行固定为 `数据库迁移：需要（...）` 或 `数据库迁移：不需要`；需要迁移时列出变更的迁移文件并给出显式迁移命令；不兼容改动附升级操作。
2. `### 不兼容改动`（可选）：带 `!` 或旧式 `BREAKING CHANGE:` 的提交，正文第一段写明升级动作。
3. `## 新功能`、`## 修复`、`## 性能`：只列 `feat`、`fix`、`perf` 的面向使用者变化，带 scope 和提交链接。
4. `## 维护`：`refactor`、`docs`、`style`、`test`、`build`、`ci`、`chore`、`revert` 折叠在 `<details>` 里，不干扰升级者。
5. `## 部署`：固定版本镜像地址（amd64/arm64）、`docker pull`、首次启动和升级文档链接；有上一版本时附完整 compare 链接。

数据库迁移标记来自上一标签到当前标签之间 `drizzle/` 下新增或修改的 `.sql` 文件；删除旧迁移不会误报。收拢基线 `drizzle/0000_baseline.sql` 会额外提示只登记基线、不改写数据，以及更早版本需要先升级到 v0.16.0。写提交信息时，面向使用者的改动放 `feat`、`fix`、`perf`，内部整理放 `refactor`、`docs`、`test` 等；需要升级动作的破坏性改动加 `!` 并在正文第一段写清楚。

## 失败与重试

- **test 失败**：没有发布任何镜像标签或 Release。修复问题后在 `main` 上提交，删除失败标签并重推：`git tag -d vX.Y.Z`、`git push origin :refs/tags/vX.Y.Z`，再运行 `npm run release -- X.Y.Z`。之前按 digest 推送的镜像层没有标签，可被后续构建复用。
- **image 失败**：同样不会发布；确认 runner 或构建问题后，在上述删标签重推前先修复，或直接在 Actions 页面重跑失败的 Release workflow。
- **publish 失败**：测试和镜像都已通过，可在 Actions 页面重跑失败 job；若 Release 已创建但内容不完整，可重新生成说明并编辑 Release：`node scripts/release-notes.mjs vX.Y.Z`。

部署升级步骤、迁移备份和回滚说明见 [部署与运维](deployment.md#6-升级与迁移)。
