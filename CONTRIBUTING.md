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
npm run typecheck     # 类型检查（含未使用变量检查）
npm test              # Vitest 单元与集成测试
npm run test:e2e      # Playwright 浏览器测试，针对独立的生产构建
```

Pull Request 会自动跑类型检查和单元测试；浏览器测试比较慢，请在本地运行。

- 涉及界面的改动，请对照 [产品与视觉规格](docs/product-and-visual.md)，并在桌面、390px、320px 三种宽度下检查。
- 涉及数据结构的改动，用 `npm run db:generate` 生成迁移，迁移和依赖它的代码放在同一个提交里。
- 规格变化时，请同步更新 `docs/` 中对应的文档。

## 提交信息

遵循 [约定式提交](https://www.conventionalcommits.org/zh-hans/v1.0.0/)，细则见 [AGENTS.md](AGENTS.md)。例如：

```text
feat(editor): keep the cursor position after autosave
fix(public): underline arrow links as one continuous line
```

## 许可

提交的代码将以本仓库的 [MIT 许可](LICENSE) 发布。
