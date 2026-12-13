# 参与贡献

Limpid.Ink 是一个个人博客项目，欢迎提 Issue 报告问题或提出想法，也欢迎 Pull Request。较大的改动请先开 Issue 讨论，避免白费功夫。

## 开发环境

需要 Node.js 22.12+ 或 24。

```bash
npm ci
LOCAL_ADMIN_EMAIL=you@example.com LOCAL_ADMIN_PASSWORD=your-password npm run setup:dev
npm run build:local && npm run preview:local    # 在 127.0.0.1:3000 用隔离的开发数据预览
```

## 提交前请确认

```bash
npm run check         # 类型检查和 Vitest 单元测试，同时跑，约 40 秒
npm run test:e2e      # Playwright 浏览器测试，针对独立的生产构建
```

Pull Request 会自动跑类型检查和单元测试；浏览器测试比较慢，请在本地运行。浏览器测试的生产构建按源文件内容缓存，只改测试时不会重新构建。测试产生的数据库、图片、截图都在系统临时目录的 `limpid-ink-tests/` 下，不会留在项目里。更多细节见 [AGENTS.md](AGENTS.md) 的“测试”一节。

- 涉及界面的改动，请对照 [产品与视觉规格](docs/product-and-visual.md)，并在桌面、390px、320px 三种宽度下检查。
- 涉及数据结构的改动，用 `npm run db:generate` 生成迁移，迁移和依赖它的代码放在同一个提交里。
- 规格变化时，请同步更新 `docs/` 中对应的文档。

## 提交信息

遵循 [约定式提交](https://www.conventionalcommits.org/zh-hans/v1.0.0/)，全部小写，描述和正文用简体中文，细则见 [AGENTS.md](AGENTS.md)。例如：

```text
feat(editor): 自动保存后保持光标位置
fix(public): 箭头链接的下划线连成一条
```

## 发版（维护者）

```bash
npm run release -- --dry-run    # 预览：下一个版本号和将要包含的提交
npm run release                 # 本地检查 → 改版本号 → 提交 → 打标签 → 推送
```

版本号按上次发版以来的提交推断：有 `feat` 升次版本号，只有 `fix` 等升修订号，有 `!` 或 `BREAKING CHANGE` 升主版本号（1.0 之前升次版本号）。也可以直接指定，如 `npm run release -- 0.3.0`。

推送 `vX.Y.Z` 标签会触发 GitHub 上的发版流程：重跑类型检查、单元测试和浏览器测试，构建 amd64 与 arm64 镜像并推送到 `ghcr.io/gitzhiqing/limpid.ink`，最后按约定式提交生成更新说明并发布 GitHub Release。任一步失败都不会发布。

## 许可

提交的代码将以本仓库的 [MIT 许可](LICENSE) 发布。
