# Contributing to Antigravity Auto Handoff

欢迎为 `antigravity-auto-handoff` 提交 PR 或 Issue！在修改代码前，请先了解本项目的核心工程约束：

## 核心架构约束（Hard Invariants）

1. **零外部依赖（Zero Dependencies）**：
   - `package.json` 必须保持零 `dependencies` 与零 `devDependencies`，仅使用 Node.js（`>= 22.13.0`）内置模块（`node:fs`, `node:http`, `node:net`, `node:crypto`, `node:test` 等）。
2. **100% 保护 Prefix Cache**：
   - 插件仅允许注册轻量级 `Stop` Hook（永远向标准输出返回 `{}`）。
   - **禁止**注册会在对话链路中注入隐藏文本的 `PreInvocation` Hook，也不得输出会导致后端异常的 `systemMessage.metadata`。
3. **Trusted Types 安全（零 `innerHTML`）**：
   - `src/ui/chatbar-widget.js` 必须全部使用 Shadow DOM 与原生 DOM API（`document.createElement`、`textContent`、`appendChild` 等），严格禁止 `innerHTML` 或 `insertAdjacentHTML`。
4. **跨平台编码与防打扰红线**：
   - 安装、卸载与测试脚本绝不可杀死用户运行中的 Antigravity / `language_server` / `antigravity-codex-theme` 进程，也不可覆盖或破坏用户 `.desktop` / `argv.json` / `.lnk` 中的现有代理或 CDP 参数。
   - Windows 资产须保持严格编码规范：`点我一键启动或设置.bat` 为纯 ASCII + CRLF；`plugin/stop-hook.cmd` 为 CRLF；`scripts/*.ps1` 为 UTF-8 BOM + CRLF。

## 本地开发与校验

```bash
# 1. JS/MJS 语法检查
npm run check

# 2. Shell 脚本语法检查（Linux / macOS）
bash -n scripts/*.sh plugin/*.sh 点我一键启动或设置.sh

# 3. 运行全量单元测试与跨平台安装器沙箱测试
npm test

# 4. （可选）实机 CDP 端到端验证（需本机 Antigravity 正在运行）
npm run test:e2e
```

在 Windows PowerShell 下可额外校验 `.ps1` 语法树：

```powershell
[System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path scripts\install-windows.ps1), [ref]$null, [ref]$errors)
```

## 目录分工

- `src/core/`：配置管理、LanguageServer 客户端、上下文追踪、交接包构建与脱敏、四重防环状态机。
- `src/daemon/`：纯 Node RFC 6455 CDP 客户端与本地 HTTP 桥接守护进程。
- `src/ui/`：聊天框 Shadow DOM 胶囊/悬浮面板/倒计时横幅，以及独立网页控制台。
- `bin/`：`agy-handoff` 跨平台 CLI 入口。
- `plugin/`：轻量级 `Stop` Hook 插件清单与脚本（`stop-hook.sh`、`stop-hook.mjs`、`stop-hook.cmd`）。
- `scripts/`：Windows（`.ps1`）与 Linux（`.sh`）安装/卸载脚本。
- `tests/`：核心引擎测试、UI/Daemon 测试、Linux 安装器测试、Windows 跨平台测试与 E2E 验证脚本。
