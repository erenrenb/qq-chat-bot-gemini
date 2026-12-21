# 贡献指南（Contributing Guide）

感谢你关注并愿意参与 **qq-chat-bot-gemini**！无论是提交 Bug 报告、改进文档、补充测试还是提交代码 PR，我们都非常欢迎。

## 1. 参与方式

- **反馈问题（Bug Report）**：通过 [Issues](https://github.com/erenrenb/qq-chat-bot-gemini/issues) 使用 Bug 模板提交复现步骤、运行环境与脱敏日志。
- **提出建议（Feature Request）**：欢迎在 Issues 中讨论新需求，或查看 `[Roadmap]` Issue 认领计划中的特性。
- **提交代码或文档（Pull Request）**：遵循下方的标准 Fork & PR 协作流程。

## 2. 标准开发与协作流程

1. **Fork 本仓库**到你自己的 GitHub 账号，并克隆到本地：
   ```bash
   git clone https://github.com/<你的用户名>/qq-chat-bot-gemini.git
   cd qq-chat-bot-gemini
   git remote add upstream https://github.com/erenrenb/qq-chat-bot-gemini.git
   ```
2. **基于最新的 `main` 创建特性/修复分支**：
   ```bash
   git checkout -b feat/your-feature   # 或 fix/issue-summary、docs/readme-update
   ```
3. **完成修改并在本地执行检查**：
   - JavaScript/ESM 语法检查：
     ```bash
     for f in scripts/*.mjs patches/dsh-qq-access/index.mjs patches/dsh-qq-access/lib/*.mjs; do node --check "$f"; done
     ```
   - 单元测试（若存在 `tests/`）：
     ```bash
     node --test tests/*.test.mjs
     ```
4. **使用清晰的 Commit 信息**（推荐 [Conventional Commits](https://www.conventionalcommits.org/) 规范）：
   - `feat:` 新功能
   - `fix:` Bug 修复
   - `docs:` 文档更新
   - `chore:` 构建、CI、配置或工程规范维护
   - `test:` 补充或修改测试
5. **推送分支并提交 Pull Request**：
   - 在 PR 描述中说明改动背景、方案与验证方式；
   - 如解决对应 Issue，请在描述中注明 `Closes #<Issue编号>`；
   - 确保 GitHub Actions CI 检查全部通过。

## 3. 安全与合规红线（提交前必查）

- **严禁提交任何敏感信息**：包括但不限于 `GEMINI_API_KEY`、第三方生图 API Key、真实 QQ 号、QQ Cookie、`NAPCAT_WEBUI_TOKEN`、`.env` 文件或 `data/` 运行时目录。
- 所有配置示例只能修改 `.env.example` 与 `templates/` 下的公开脱敏模板。
- **尊重上游许可证与版权**：本项目复用和扩展了上游开源组件（如 `dsh-qq-access`、`jev-decision-kit`），涉及上游目录修改时请保留原有 `LICENSE` 与版权声明，鼓励将通用 Bug 修复同步回馈上游社区。

## 4. 社区行为准则

所有参与者请遵守本项目的 [行为准则（CODE_OF_CONDUCT.md）](CODE_OF_CONDUCT.md)，保持友善、尊重与建设性的沟通氛围。
