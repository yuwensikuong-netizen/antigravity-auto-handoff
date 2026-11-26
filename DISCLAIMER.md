<div align="center">

<h1>免责协议与开源合规声明</h1>
<p><strong>Disclaimer &amp; Third-Party License Notice for <code>antigravity-auto-handoff</code></strong></p>

<p>
  <a href="#中文免责协议">简体中文</a> ·
  <a href="#english-disclaimer">English</a> ·
  <a href="./README.md">返回中文主页</a> ·
  <a href="./README.en.md">English README</a> ·
  <a href="./LICENSE">MIT License</a>
</p>

</div>

---

## 中文免责协议

> [!IMPORTANT]
> 在安装、运行或二次分发 `antigravity-auto-handoff`（Antigravity 自动续接助手）之前，请仔细阅读以下条款。使用本软件即表示您已充分理解并同意自行承担相关使用风险。

### 1. 非官方声明（No Official Affiliation）
`antigravity-auto-handoff` 是由社区开发者与 **Google Gemini** 协同构建的独立开源工具，与 **Google LLC** 或 **Antigravity 官方团队**没有任何官方隶属、授权、赞助、背书或合作关系。文档与界面中提及的 Antigravity、Gemini、Windows、macOS、Linux 及第三方开源项目名称与商标均归其各自所有者所有。

### 2. 按“现状（AS IS）”提供，无任何担保
本软件基于 [MIT License](./LICENSE) 开源分发。在适用法律允许的最大范围内，作者及所有贡献者按**“现状（AS IS）”**和**“现有（AS AVAILABLE）”**基础提供本软件，不作任何明示或暗示的担保，包括但不限于适销性、特定用途适用性、持续可用性、跨版本兼容性或不侵权担保。

### 3. 使用风险与配额责任自负
使用本工具所产生的任何直接或间接后果均由使用者自行评估并承担全部责任，包括但不限于：
- 通过本地 Chrome DevTools Protocol（CDP）向客户端窗口注入 Shadow DOM 界面控件（本工具从不修改官方 `app.asar` 安装包）；
- 自动备份并补全 `.lnk` 快捷方式、`.desktop` 启动项或 `argv.json` 中的 `--remote-debugging-port` 启动参数；
- 后台守护进程常驻运行、自动整理交接包并调用本地 `LanguageServerService` / `agentapi` 创建新会话及发送续跑提示词；
- 自动化接力可能触发的模型调用、Token 消耗、API 配额/费用变化、客户端行为变动或任务中断。

本工具提供了模拟倒计时预览（`--simulate`）、操作前自动备份（`backups/`）、四重防死循环护栏以及一键干净卸载脚本；请勿在超出您授权范围的系统或生产环境中部署使用。

### 4. 本地运行、隐私保护与密钥脱敏提醒
本工具的所有上下文监控、交接包构建与本地 HTTP / WebSocket 桥接服务**完全在本机回环地址（`127.0.0.1`）运行**，绝不向任何第三方服务器上传聊天记录、代码片段或个人配置。  
尽管交接包生成器内置了常见 API Key / Token / 密码正则脱敏规则，但在处理高度机密仓库、企业专有代码或生产凭据时，仍强烈建议您在触发交接、复制到剪贴板或对外分享前，自行复核本地归档文件（`~/.gemini/antigravity/auto-handoff/handoffs/`）。

### 5. 净室实现与第三方开源协议合规
本仓库中的所有源代码均采用**净室方式独立编写实现**，整体遵循 [MIT License](./LICENSE)。  
在研发过程中，我们调研并参考了社区内众多优秀 Antigravity 与自动交接开源项目的设计思路，并在 [`README.md`](./README.md#致谢) 与 [`README.en.md`](./README.en.md#acknowledgments) 中逐一列明原仓库链接与许可证以表感谢。对于采用非商业许可（如 `PolyForm-Noncommercial-1.0.0`）或未附带 `LICENSE` 文件的参考项目，我们严格遵守其版权边界，仅吸取架构与避坑经验，**未复制任何一行源代码**。

### 6. 随时可撤销与干净卸载
如您不再需要本工具或遇到不兼容情况，随时可运行对应平台的卸载命令（`scripts\uninstall-windows.ps1`、`scripts/uninstall-linux.sh` 或 `agy-handoff uninstall`）停止后台守护进程并移除插件与自启项，且卸载过程不会删除原版 Antigravity 快捷方式或其他第三方插件。

---

## English Disclaimer

> [!IMPORTANT]
> Please read this notice carefully before installing, running, or redistributing `antigravity-auto-handoff`. By using this software, you acknowledge and accept the terms below.

### 1. No Official Affiliation
`antigravity-auto-handoff` is an independent, community-built open-source project developed with the assistance of **Google Gemini**. It is **not affiliated with, authorized by, sponsored by, endorsed by, or officially connected to Google LLC or the Antigravity team**. All product names, trademarks, and brand identifiers belong to their respective owners.

### 2. Provided "AS IS" Without Warranty
This software is distributed under the [MIT License](./LICENSE). To the maximum extent permitted by applicable law, the authors and contributors provide the software **"AS IS"** and **"AS AVAILABLE"**, without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose, uninterrupted compatibility across client updates, or non-infringement.

### 3. Assumption of Risk & Quota Responsibility
You assume full responsibility for all direct or indirect outcomes resulting from using this tool, including but not limited to:
- Mounting Shadow DOM UI controls into the local client window over Chrome DevTools Protocol (CDP) (official `app.asar` bundles are never modified);
- Backing up and patching `.lnk` shortcuts, `.desktop` launchers, or `argv.json` with `--remote-debugging-port` launch flags;
- Running a background daemon that reads local conversation state and triggers automated conversation creation via local `LanguageServerService` / `agentapi`;
- Any model invocations, token usage, API/plan quota consumption, workspace side effects, or workflow interruptions.

Simulation mode (`--simulate`), pre-edit backups (`backups/`), 4-guard anti-loop protections, and clean uninstallers are included to help you operate safely, but you remain responsible for evaluating suitability in your own environment.

### 4. Local-Only Processing, Privacy & Secret Redaction Notice
All context tracking, handoff brief generation, and HTTP/WebSocket bridge traffic run **strictly on local loopback (`127.0.0.1`)** with zero external telemetry or third-party data uploads.  
Although built-in regex redaction scrubs common API keys, tokens, and credentials, you should still review archived handoff briefs (`~/.gemini/antigravity/auto-handoff/handoffs/`) before sharing them externally or when working with highly confidential repositories.

### 5. Clean-Room Implementation & Third-Party License Compliance
All source code in this repository was **independently authored (clean-room)** under the [MIT License](./LICENSE).  
Design ideas and ecosystem insights from community open-source projects are explicitly credited with original links and licenses in [`README.md`](./README.md#致谢) and [`README.en.md`](./README.en.md#acknowledgments). For reference repositories published under non-commercial terms (such as `PolyForm-Noncommercial-1.0.0`) or without a `LICENSE` file, we strictly respect their copyright boundaries and draw only high-level architectural/pitfall lessons—**zero source code was copied**.

### 6. Safe Opt-Out & Clean Uninstall
You may remove this tool at any time via `scripts\uninstall-windows.ps1`, `scripts/uninstall-linux.sh`, or `agy-handoff uninstall`. Uninstalling stops the background daemon and removes managed plugin/autostart artifacts without deleting your original Antigravity shortcuts or unrelated plugins.
