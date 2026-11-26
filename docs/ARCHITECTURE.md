# Antigravity 自动续接助手（`antigravity-auto-handoff`）架构与接口契约

> 本文档描述 `antigravity-auto-handoff` 的核心架构、模块职责边界、导出函数签名与安全不变量。

---

## 1. 产品定位与核心目标

- **双端应用内控制（聊天框底栏胶囊 + 原生设置侧边栏页签）**：通过本机 `DevToolsActivePort` 纯 Node 原生 WebSocket（零外部 npm 依赖）将胶囊 `#ag-auto-handoff-pill`、悬浮面板 `#ag-auto-handoff-popover`、倒计时横幅 `#ag-auto-handoff-banner` 挂载进聊天输入框底部工具栏，同时在 Antigravity 原生设置侧边栏挂载 **`设置 -> 自动续接` (`v1.0.0`)** 页签（紧邻 `Codex 主题` 并互斥切换），提供完整阈值滑块、开关、7 项绿灯体检与最近交接记录。全部使用 **Shadow DOM + 纯 DOM API（零 `innerHTML` / `insertAdjacentHTML`）**，100% 兼容 Chromium Trusted Types 且不被 i18n 扫描器误改。
- **100% 保护日常前缀缓存命中（Prefix Cache）+ 新窗口第 2 步快速恢复高缓存命中**：
  - 日常监控走旁路读取（`transcript.jsonl` 增量尾部 + `LanguageServerService` 按 `stepCount` 节流校准），**绝不注册会注字的 `PreInvocation` Hook，绝不输出会导致后端异常的 `systemMessage.metadata`**，日常对话注入 `0` 字节，缓存命中率零损耗。
  - 触发交接时，使用确定性代码合并 `transcript.jsonl` + `transcript_full.jsonl`（带密钥脱敏、最近 3 轮原话尾巴 `carriedTail`、修改文件与 `git status`、失败死胡同 `Dead Ends`），在相同 `projectId` 与相同 `model` 下通过原生 `ConversationService/CreateConversation`（带模型名降级重试、`agentapi` 二级兜底、剪贴板+桌面通知三级兜底）发送**结构固定的首条交接消息**，复用系统提示词缓存并让新窗口从第 2 步起快速恢复缓存命中。
- **四重防死循环 / 防并发护栏**：
  - `O_CREAT | O_EXCL` 单会话原子锁 + `ledger.json` 消费账本（防重复开窗与连点竞态）；
  - 主/子代理精确隔离（同时校验 `GetConversation.metadata.parentConversationId` 与 `transcript.jsonl` 头部是否含 `USER_INPUT`，严禁子代理或 `/swarm` 工人触发交接）；
  - 等待当前轮次收尾（`RUN_STATE_RUNNING` 时显示“待本轮收尾后续接”，等 `RUN_STATE_IDLE` 再进倒计时，杜绝新旧窗口同时改同一份代码；输入框正在打字时自动暂停倒计时）；
  - 新窗口净空门槛 `floorTokens + 40,000` + 连续无人接管 `2` 次熔断刹车。
- **跨平台零基础“点开就能用”与升级韧性**：
  - **零桌面图标污染默认策略**：Windows 与 Linux 安装器默认仅写入**开始菜单 / 系统应用菜单**，**不再在用户桌面创建图标**，且重跑安装器时会自动清理历史遗留的桌面快捷方式（仅在显式传入 `--with-desktop-shortcut` / `-WithDesktopShortcut` 时创建桌面快捷方式）。
  - **系统与客户端升级韧性**：绝不修改官方 `app.asar` 文件，Antigravity 日常更新后通过 CDP + `WIDGET_VERSION` 自动热更新保持可用；Windows 守护进程每 5 分钟执行一次后台 `.lnk` 参数自愈（`maybeAutoHealWindowsShortcuts`），若 Antigravity 客户端升级重置了直接指向 `.exe` 的 `.lnk` 快捷方式参数，会自动备份并重新补全 `--remote-debugging-port=0`。
  - **Windows 零配置架构**：双击根目录纯 ASCII/CRLF `点我一键启动或设置.bat` 启动 `scripts/install-windows.ps1`（同时兼容 Windows PowerShell 5.1 与 PowerShell 7+），自动探测独立 Node `>= 22.13` 或无缝回落复用 `Antigravity.exe` / `Antigravity - Insiders.exe` 内置 Electron 运行时（`ELECTRON_RUN_AS_NODE=1`）；写入 UTF-8（`chcp 65001`）`.cmd` 包装脚本与 UTF-16LE BOM 静默 `.vbs` 启动器（通过 `wscript.exe` `WScript.Shell.Run` / `Start-Process` 彻底避免标准输出管道句柄继承与挂起），配置 `schtasks` / `HKCU\...\Run` / Startup 登录自启与开始菜单快捷方式；安全修补 `~/.antigravity/argv.json` 并**仅对直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的桌面、开始菜单与任务栏（`User Pinned\TaskBar`）`.lnk` 追加 CDP 参数**（绝不改动 `wscript.exe` 等自定义脚本启动器，归入 `skippedWrappers` 提示用户），且隔离 `-HomeDir` / `--home` 模式严格禁止触碰宿主机壳目录与全局自启项。
  - **Linux 便携架构**：默认写入系统应用菜单快捷方式与项目根目录 `点我一键启动或设置.sh`、独立本地中文网页控制台、自动探测系统或 `nvm` Node `>= 22.13` 绝对路径、`systemd --user` 开机自启守护服务，且**严格保护用户现有 `.desktop` 文件中的 `HTTPS_PROXY=http://127.0.0.1:<proxy-port>` 等代理配置**。

---

## 2. 模块与目录结构

- **核心引擎（`src/core/`）**：
  - `src/core/config.mjs`
  - `src/core/ls-client.mjs`
  - `src/core/context-tracker.mjs`
  - `src/core/handoff-builder.mjs`
  - `src/core/state-machine.mjs`
- **守护进程与界面（`src/daemon/`, `src/ui/`）**：
  - `src/daemon/cdp-client.mjs`
  - `src/daemon/server.mjs`
  - `src/ui/chatbar-widget.js`
  - `src/ui/standalone-panel.mjs`
- **CLI、原生插件与安装器（`bin/`, `plugin/`, `scripts/`）**：
  - `bin/agy-handoff.mjs`
  - `scripts/install-windows.ps1`
  - `scripts/uninstall-windows.ps1`
  - `scripts/install-linux.sh`
  - `scripts/uninstall-linux.sh`
  - `plugin/plugin.json`
  - `plugin/hooks.json`
  - `plugin/stop-hook.sh`
  - `plugin/stop-hook.mjs`
  - `plugin/stop-hook.cmd`
  - `点我一键启动或设置.bat`
  - `点我一键启动或设置.sh`
- **测试套件（`tests/`）**：
  - `tests/core.test.mjs`
  - `tests/ui-daemon.test.mjs`
  - `tests/installer.test.mjs`
  - `tests/windows.test.mjs`
  - `tests/e2e-live-verify.mjs`

---

## 3. 技术与环境硬性约束

- **零外部依赖**：`package.json` 设置 `"type": "module"`，**禁止安装任何第三方 npm 包**，100% 使用 Node `>= 22.13.0` 内置模块（`node:fs`, `node:path`, `node:os`, `node:http`, `node:https`, `node:net`, `node:crypto`, `node:child_process`, `node:test`, `node:assert`）。
- **运行时数据目录**：
  - `getDataDir(customHome)` 默认返回 `process.env.AGY_HANDOFF_HOME || path.join(os.homedir(), '.gemini', 'antigravity', 'auto-handoff')`
  - 当传入 `customHome`（非空字符串）时，返回 `path.join(customHome, '.gemini', 'antigravity', 'auto-handoff')`
  - 其下文件与目录：
    - `config.json`
    - `bridge.json`（`{ pid, host: "127.0.0.1", port, token, uiToken, startedAt }`，文件权限 `0o600`）
    - `daemon.pid`
    - `ledger.json`
    - `locks/<cid>.lock`
    - `handoffs/<ts>-<cid8>.md`

---

## 4. `src/core/*` 精确导出签名

### 4.1 `src/core/config.mjs`
- `export const DEFAULT_CONFIG = Object.freeze({ enabled: true, mode: 'auto', warnPercent: 75, handoffPercent: 85, countdownSec: 8, switchBehavior: 'navigate', maxChainDepth: 2, copyToClipboard: true, desktopNotify: true });`
- `export function normalizeConfig(raw)` -> 校验并归一化配置字段与上下限约束。
- `export function atomicWriteFileSync(targetPath, content, options)` -> 同目录临时文件 + `renameSync`（Windows `EPERM`/`EBUSY`/`EACCES` 短退避重试与临时文件兜底清理）。
- `export function getDataDir(customHome)`
- `export function loadConfig(customHome)` -> 返回合并后的规范化配置对象（兼容 BOM；不存在或 JSON 损坏时安全回落 `DEFAULT_CONFIG`）。
- `export function saveConfig(patch, customHome)` -> 校验字段类型与上下限（`mode` 仅限 `'auto' | 'notify'`，`switchBehavior` 仅限 `'navigate' | 'background'`，`handoffPercent` 限制在 `[10, 98]`，`warnPercent` 限制在 `[5, 95]` 且始终自动约束为 `<= handoffPercent - 5`，`countdownSec` 限制在 `[3, 60]`，`maxChainDepth` 限制在 `[1, 10]`），通过 `atomicWriteFileSync` 原子落盘，返回保存后的配置对象。

### 4.2 `src/core/ls-client.mjs`
- `export function cleanChildEnv(baseEnv = process.env, { platform = process.platform } = {})`
  - 克隆环境变量并移除 `ELECTRON_RUN_AS_NODE`（Windows 下大小写不敏感移除），防止外部非 Node 工具误进 Electron Node 模式。
- `export function discoverLanguageServers(geminiAntigravityDir)`
  - 扫描 `${geminiAntigravityDir || path.join(os.homedir(), '.gemini', 'antigravity')}/daemon/hub_*.json`
  - 使用 `process.kill(pid, 0)` 过滤存活进程（遇到 `EPERM` 视为存活，`ESRCH` 视为已退出）
  - 按 `lsVersion` 降序（semver 数值比较）、再按文件 `mtimeMs` 降序排序，返回 `Array<{ pid, httpPort, httpsPort, lsVersion, csrfToken, filePath }>`。
- `export async function getConversation(server, conversationId)`
  - 调用 `POST http://127.0.0.1:${server.httpPort}/product.v1.ConversationService/GetConversation`
  - Headers: `Content-Type: application/json`, `Connect-Protocol-Version: 1`, `x-antigravity-csrf-token: ${server.csrfToken}`
  - Body: `{ conversationId }`
- `export async function listConversations(server, opts = {})`
  - 调用 `POST http://127.0.0.1:${server.httpPort}/product.v1.ConversationService/ListConversations`
- `export async function updateConversation(server, conversationId, annotations)`
  - 调用 `POST http://127.0.0.1:${server.httpPort}/product.v1.ConversationService/UpdateConversation`（方便测试归档清理）
- `export async function getTrajectorySummaries(server)`
  - 调用 `POST http://127.0.0.1:${server.httpPort}/exa.language_server_pb.LanguageServerService/GetAllCascadeTrajectories`（同时带 `x-antigravity-csrf-token` 与 `X-Codeium-Csrf-Token`）
  - Body: `{ metadata: { ideName: 'antigravity', extensionName: 'antigravity', locale: 'zh-cn' } }`
- `export async function getGeneratorMetadata(server, cascadeId)`
  - 调用 `POST http://127.0.0.1:${server.httpPort}/exa.language_server_pb.LanguageServerService/GetCascadeTrajectoryGeneratorMetadata`
- `export function resolveAgentApiBin(agentapiPath, geminiAntigravityDir, { platform = process.platform } = {})` & `export function unwrapWindowsBatchLauncher(binPath)`
  - 在 `win32` 下按 `agentapi.exe` / `agentapi.cmd` / `agentapi.bat` / `agentapi` 顺序探测存在性；Unix 下探测 `agentapi`。当命中 `.bat`/`.cmd` 包装脚本（如 `"...\language_server.exe" agentapi %*`）时，`unwrapWindowsBatchLauncher` 自动解包出直接 `.exe` 命令及固定前缀参数。
- `export async function copyTextToClipboard(text, execFileFn, { platform = process.platform } = {})` & `export async function sendDesktopNotification(title, body, execFileFn, { platform = process.platform } = {})`
  - 跨平台剪贴板与桌面通知（`win32` 使用 `StreamReader(OpenStandardInput(), UTF8)` PowerShell `Set-Clipboard` -> `clip.exe` 与已注册 PowerShell AUMID 隐藏 Toast；`darwin` `pbcopy` / `osascript`；`linux` `xclip` / `wl-copy` / `xsel` 与 `notify-send`）。
- `export async function dispatchNewConversation({ server, projectId, title, model, promptText, copyToClipboard = true, desktopNotify = true, execFileFn, agentapiPath, geminiAntigravityDir, platform = process.platform })`
  - 返回 `Promise<{ ok: boolean, tier: 'rpc'|'agentapi'|'clipboard', newConversationId: string, error?: string }>`：
    - **Tier 1**：`ConversationService/CreateConversation`（传入 `projectId`、`title`、`tags: ['auto-handoff']`、`prompt: [{ text: promptText }]` 及可选 `model`；若因自定义 `model` 名报 HTTP 4xx/5xx，立即去掉 `model` 字段重试一次）；
    - **Tier 2**：动态探测 `agentapi`（Windows 对 `.bat`/`.cmd` 优先解包直连目标 `.exe` 走 `CreateProcessW`，彻底规避 `cmd.exe` 换行截断、8191 字符限制与元字符风险；无法解包时回落 `cmd.exe /d /s /c call` 并校验换行/元字符/长度上限，全程剥离 `ELECTRON_RUN_AS_NODE` 且 `windowsHide: true`）执行 `new-conversation --title=... <promptText>` 并解析输出的 conversationId；
    - **Tier 3（及当 `copyToClipboard === true` 时的可选同步剪贴板备份）**：跨平台剪贴板 + 桌面通知兜底。

### 4.3 `src/core/context-tracker.mjs`
- `export function decodeWorkspacePaths(rawUris)` -> 跨平台解析工作区 URI（Windows `file:///c:/...` / `file:///C%3A/...` / UNC 路径与 POSIX `file:///workspace/...`）。
- `export function createContextTracker({ geminiAntigravityDir } = {})` -> 返回 `{ getSessionSnapshot(conversationId, server), resetCache() }`
- `getSessionSnapshot(conversationId, server)` 返回对象结构至少包含：
  ```js
  {
    conversationId,
    exists: boolean,
    isSubagent: boolean,
    subagentReason: string,
    runState: 'RUN_STATE_IDLE' | 'RUN_STATE_RUNNING' | 'RUN_STATE_CANCELLING' | 'UNKNOWN',
    projectId: string,
    title: string,
    model: string,
    workspacePaths: string[],
    usedTokens: number,
    maxTokens: number,
    percent: number,            // 0~100 保留1位小数或整数
    inputTokens: number,
    cacheReadTokens: number,
    outputTokens: number,
    stepCacheHitPercent: number,
    sessionCacheHitPercent: number,
    compactedRecently: boolean,
    stepCount: number,
    updatedAtMs: number
  }
  ```
- 核心读取逻辑：
  - 读取 `${geminiAntigravityDir}/brain/${conversationId}/.system_generated/logs/transcript.jsonl`：
    - 头部前 4KB + `getConversation` 的 `metadata.parentConversationId` 双重判定 `isSubagent`（凡有 `parentConversationId` 或首条记录无 `USER_INPUT` 且含 `[Message] timestamp=` 均判为 `isSubagent: true`）；
    - 尾部 64KB（**当读取偏移 `offset > 0` 时必须丢弃第一行残片 `lines.slice(1)`**）提取最新 `PLANNER_RESPONSE` 的 `model`、`input_tokens`、`cache_read_tokens`、`output_tokens`，计算 `stepCacheHitPercent = cache_read / (input + cache_read) * 100`；
    - 按文件 `mtimeMs:size` 缓存全量累计缓存命中率 `sessionCacheHitPercent`；
    - 检测尾部是否存在晚于最后一次 `PLANNER_RESPONSE` 的 `CHECKPOINT` 步骤以处理 `/compact` 瞬态复位；
  - 结合 `getTrajectorySummaries`（按 `stepCount` 变化节流调用 `getGeneratorMetadata`）获取 `maxContextTokens`（缺省按模型名兜底：Gemini `524288`、其他 `200000`）与 `estimatedTokensUsed`，取 `usedTokens = Math.max(estimatedTokensUsed, inputTokens + cacheReadTokens)`（若刚刚发生 `/compact` 且 `gen_metadata` 尚未更新则避免假满窗）。

### 4.4 `src/core/handoff-builder.mjs`
- `export function redactSecrets(text)`：脱敏 `sk-[A-Za-z0-9_-]{16,}`、`ghp_[A-Za-z0-9]{20,}`、`github_pat_...`、`glpat-...`、`xox[baprs]-...`、`AIza[A-Za-z0-9_-]{20,}`、`Bearer [A-Za-z0-9._-]+`、`PRIVATE KEY`、`ANTIGRAVITY_CSRF_TOKEN=[^\s"']+` 及 URL 查询参数中的 `token=` / `key=` / `secret=` 等敏感凭证，替换为 `[REDACTED]`。
- `export function buildHandoffPackage({ conversationId, title, projectId, model, workspacePaths, geminiAntigravityDir, dataDir })`
  - 返回 `{ promptText, archivePath, summary: { userTurns, modifiedFiles, errorsCount } }`
  - 逻辑：按 `step_index` 合并 `transcript.jsonl` 与 `transcript_full.jsonl`（存在则读，无则仅用 `transcript.jsonl`），剥离 `<USER_REQUEST>` 外壳与系统附加元信息，提取：
    1. 原始任务目标与全部用户需求/约束原话时间线；
    2. 最近 3 轮完整用户与助手对话尾巴（`carriedTail`）；
    3. 修改过的文件列表（从工具调用 `write_file`/`edit_file` 等提取）+ 工作区 `git status --short`（带 2s 超时保护，非 git 目录安全跳过）；
    4. 失败工具报错或死胡同（`Dead Ends`）；
    5. 拼装成**结构固定、带接力指令的首条交接 Prompt**（明确告知新窗口“这是自动续接会话，请直接继续未完成工作，无需重复确认已完成的步骤”），同步写入 `${dataDir}/handoffs/<ts>-<cid8>.md` 留档。

### 4.5 `src/core/state-machine.mjs`
- `export function createHandoffStateMachine({ dataDir, nowFn = Date.now })`
- 持久化 `${dataDir}/ledger.json` 与原子锁 `${dataDir}/locks/<cid>.lock`（`fs.openSync(lockPath, 'wx')`）。
- 导出方法：
  - `evaluate(snapshot, config)`：返回完整决策状态：
    `{ phase, reason, countdownLeftSec, canTrigger, waitingForIdle, pausedByTyping, blockedReason, chainDepth, floorTokens, effectiveThresholdPercent, simulationActive }`
    - `phase` 取值：`'disabled' | 'subagent_blocked' | 'cooldown_or_locked' | 'floor_guard' | 'chain_limit' | 'idle' | 'warn' | 'waiting_idle' | 'typing_paused' | 'countdown' | 'notify_only' | 'ready_to_handoff'`
    - 实现 4 重护栏：
      1. 单会话触发过/有原子锁则不再重复触发；
      2. `snapshot.isSubagent === true` 绝不触发；
      3. `snapshot.runState === 'RUN_STATE_RUNNING'` 时处于 `waiting_idle` 不开新窗；用户打字中处于 `typing_paused` 暂停倒计时；
      4. 若本会话是接力子会话，记录首次 `floorTokens`，有效触发门槛取 `Math.max(config.handoffPercent, Math.ceil(((floorTokens + 40000) / snapshot.maxTokens) * 100))`；且若连续无人接管接力深度（`unattendedChainDepth`）达到 `config.maxChainDepth`（默认 2），进入 `chain_limit` 熔断（一旦检测到新窗口收到真实用户输入或手动触发，则重置连续无人接管计数）。
  - `startSimulation(conversationId, countdownSec)`（不要求真满窗即可演练倒计时，**不破坏真实阈值锁**，取消或结束自动清理）
  - `cancelCountdown(conversationId)`（本轮取消，记入本会话冷却/取消状态或提升暂缓阈值直到用户重置）
  - `snooze(conversationId, durationMs = 5 * 60 * 1000)`（推迟 5 分钟）
  - `setUserTyping(conversationId, isTyping)`
  - `acquireExecutionLock(conversationId, { forceManual = false } = {})` -> `{ ok, lockPath, reason? }`（使用 `wx` 原子锁，超过 120s 的僵尸锁允许清理重取）
  - `releaseExecutionLock(conversationId)`
  - `recordHandoffSuccess({ oldConversationId, newConversationId, manual = false, floorTokens = 0, archivePath = '' })`
  - `getLineage(conversationId)` -> 返回接力链历史（前序会话、后继会话、当前 `chainDepth`、最近交接归档路径）。

---

## 5. `src/daemon/*` 与 `src/ui/*` 精确契约

### 5.1 `src/daemon/cdp-client.mjs`
- 跨平台发现 `DevToolsActivePort`（优先 `AGY_BROWSER_ACTIVE_PORT_FILE`——且通过 `!isIsolatedHome` 护栏保证隔离测试不泄漏宿主机变量，其次检查 Stable 与 Insiders 的 `~/.config/Antigravity*`、`%APPDATA%\Antigravity*`、`~/Library/Application Support/Antigravity*`），并支持回落探测 `~/.antigravity/argv.json` 与 `~/.antigravity-insiders/argv.json`（JSONC 兼容 `stripJsoncComments` / `readArgvRemoteDebuggingPorts`）中的 `remote-debugging-port`。
- 仅允许连接 `127.0.0.1` / `localhost` / `::1` 的 Hub 目标页面（URL 匹配 `https://127.0.0.1:<port>/` 或 Electron Workbench `vscode-file://`）。
- 纯 Node RFC 6455 WebSocket 实现（零第三方依赖），支持 `Runtime.evaluate` 注入 `chatbar-widget.js`（注入前先安全检测是否已有健康挂载并支持按 `WIDGET_VERSION` 热更新）。

### 5.2 `src/daemon/server.mjs`
- `WIDGET_VERSION = '1.2.0'`（驱动 CDP 向运行中 Antigravity 窗口热更新设置侧边栏与胶囊 UI）；`WIN_LNK_AUTO_HEAL_INTERVAL_MS = 5 * 60 * 1000`。
- `export async function startAutoHandoffDaemon({ dataDir, geminiAntigravityDir, homeDir, runOnce = false } = {})`
  - 写入 `${dataDir}/daemon.pid` 与 `bridge.json`（`{ pid, host: '127.0.0.1', port, token, uiToken, startedAt }`，权限 `0o600`）。
  - 在 `tick()` 周期中（非隔离测试环境、Windows 平台）执行 `maybeAutoHealWindowsShortcuts()`（每 5 分钟节流一次）：扫描 Desktop / CommonDesktopDirectory / Programs / CommonPrograms / OneDrive Desktop / `User Pinned\TaskBar`，若发现直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的 `.lnk` 缺少 `--remote-debugging-port`，则先备份到 `${dataDir}/backups/` 再重新补全 `--remote-debugging-port=0`（绝不修改 `Antigravity 自动续接助手.lnk` 或自定义包装快捷方式）。
  - 本地 HTTP 桥接服务仅监听 `127.0.0.1:0`（随机空闲端口），CORS 仅放行本机回环 Origin 与 `vscode-file:` Origin：
    - `GET /`：校验 `?token=<uiToken>`，返回 `standalone-panel.mjs` 渲染的中文图形控制台 HTML（非本机回环或无有效 `uiToken` 拒绝访问）。
    - `GET /api/status`：支持 `?cid=<conversationId>`，返回 `{ ok: true, config, daemon, snapshot, decision, lineage, bridge: { port, url } }`（**敏感写操作 token 不暴露给未鉴权 Origin**；允许 `127.0.0.1` Hub Origin 携带 `X-Handoff-Token` 访问）。
    - `GET /api/doctor`：校验 `X-Handoff-Token`，返回完整 7 项诊断状态供独立网页控制台与 Antigravity 原生设置页签渲染。
    - `POST /api/config`：校验 `X-Handoff-Token` 与回环 `Origin`，更新配置并立即刷新所有已挂载页面状态。
    - `POST /api/action`：校验 `X-Handoff-Token` 与回环 `Origin`，支持：
      - `action: 'triggerNow'`（手动立即整理交接并开新窗；支持可选布尔字段 `desktopNotify` 与 `copyToClipboard` 覆盖配置，供静默 E2E 测试禁用桌面弹窗与剪贴板覆盖）
      - `action: 'simulate'`（模拟 8 秒倒计时横幅，供零基础用户预览体验）
      - `action: 'cancel'`（取消当前倒计时/模拟）
      - `action: 'snooze'`（推迟 5 分钟）
      - `action: 'typing'`（`isTyping: true/false` 上报）
      - `action: 'copyBrief'`（仅生成并复制交接单到剪贴板，不开新窗）
      - `action: 'notifyStop'`（供 `stop-hook.sh` / `stop-hook.mjs` 轻量通知）
- `export async function runDoctorCheck({ dataDir, geminiAntigravityDir, platform, homeDir } = {})` -> 返回完整自检 JSON（Node 版本、LanguageServer 连通性、`agentapi` 可用性、CDP 通道状态与 Windows 只读 `inspectRunningAntigravityProcessWindows` 运行中进程参数诊断及 `lastCdpSync` 注入状态、跨平台启动器与桌面/开始菜单/任务栏 `.lnk` `skippedWrappers`/阴影检查、守护进程在线状态与桥接端口）。

### 5.3 `src/ui/chatbar-widget.js`
- **严格禁止出现 `.innerHTML =` 或 `insertAdjacentHTML`**（100% 使用 `document.createElement` + `textContent` + `ShadowRoot`），防止 Chromium Trusted Types 拦截并防止 `codex-theme` i18n 文本节点误翻译。
- **双端 UI 挂载（`v1.2.0`）**：
  1. **聊天输入框底栏胶囊 + 悬浮面板 + 倒计时横幅**：挂载到主聊天输入框底栏内（过滤侧栏提问、子代理与语音悬浮输入框，优先当前聚焦分屏，支持 `[data-testid="model-selector-trigger"]` 行与 `.agy-composer-footer > div:first-child` / `[data-agent-composer-root]` 兜底定位）：
     - 若检测到 `#ag-live-metrics-pill` 已存在，紧随其后显示紧凑胶囊 `🔄 续接 85%`（状态色点随安全/预警/倒计时/暂缓变化）；
     - 若不存在 `#ag-live-metrics-pill`（未安装 `codex-theme` 的纯净环境），通过 `ResizeObserver` 按底栏宽度三级自适应显示（宽栏 `🟢 Ctx XX% · 缓存 XX% · 续接 85%`、窄栏自动紧凑缩写，悬停 `title` 保留完整指标）。
  2. **原生 Antigravity 设置侧边栏页签（`设置 -> 自动续接`）**：
     - 自动监听并挂载到 `[data-testid="settings-sidebar"]` 中，紧邻 `#ag-settings-nav-wrap` / `#ag-settings-nav-btn`（`Codex 主题`）下方（独立节点 `#ag-handoff-settings-nav-wrap` / `#ag-handoff-settings-nav-btn`）；
     - 点击切换时在设置主内容区挂载 Shadow DOM 面板 `#ag-auto-handoff-settings-pane`，与原生设置标签及 `Codex 主题` 实现互斥显示与同步失活切换，并支持 `globalScope.__ag_handoff_settings_tab_open` 在 `WIDGET_VERSION` 热更新时保持页签打开状态、`destroy()` 时完整卸载节点与监听器；
     - 内部包含 4 张自适应深浅色卡片：① `当前会话实时状态`（进度条、缓存命中率、交接谱系与手动操作按钮）；② `核心续接设置`（完整滑块与开关，直连 `POST /api/config`）；③ `绿灯环境体检表 · 7 项`（拉取 `GET /api/doctor`）；④ `最近交接记录` 与头部 `网页控制台` 跳转按钮。
- 优先从活动输入框祖先 `[data-testid="conversation-view"][data-cascade-id]` 提取分屏 `cid`，回落匹配 `window.location` `/\/c\/([0-9a-f-]{36})/i` 与可见视图，并提取 `projectId`（`new URLSearchParams(location.search).get('project')`）；事件处理采用 `composedPath()`，DOM 监听通过 rAF 节流。
- 监听输入框 `input` / `keydown` 事件上报 `typing` 状态（防抖 2.5s 自动恢复）。
- 点击胶囊弹出 Shadow DOM 中文控制面板 `#ag-auto-handoff-popover`（含：总开关、自动开新窗/仅提醒切换、提醒与交接双滑块、切换后自动跳转/后台静默开关、当前上下文与缓存命中详情、【立即开新窗续跑】、【模拟倒计时演练】、【复制交接单】、【打开网页控制台】）。
- 倒计时或模拟状态时，在输入框正上方挂载 Shadow DOM 倒计时横幅 `#ag-auto-handoff-banner`，带【立即交接】【推迟 5 分钟】【取消本次】按钮。
- 收到新会话 ID 且 `switchBehavior === 'navigate'`（且不是手动后台模式）时，在 `https://127.0.0.1` Hub 页面优先执行 `history.pushState({}, '', targetPath); window.dispatchEvent(new PopStateEvent('popstate'));`，并在 450ms 后若 URL 尚未生效则兜底 `window.location.assign(targetPath)`；在 Electron `vscode-file://` Workbench 窗口中自动保护不触发整页跳转。

### 5.4 `src/ui/standalone-panel.mjs`
- `export function renderStandalonePanelHtml({ port, token, initialStatus })`：生成零外部资源（纯内联 CSS/JS）的中文网页控制台，点击桌面图标即可打开，包含 7 行“绿灯环境体检表”（含实时 `聊天栏胶囊注入状态` 与目标注入错误透出）、参数滑块、历史交接记录与一键演练按钮。

---

## 6. 安全与保护红线

1. **绝不终止、重启或 `kill` 用户正在运行的 Antigravity、`language_server` 或 `antigravity-codex-daemon` 进程。**
2. **绝不破坏现有启动器与代理配置：Linux 下保护 `~/.local/share/applications/antigravity-app.desktop` 中的 `HTTPS_PROXY=http://127.0.0.1:<proxy-port>` 等环境变量（已有 `--remote-debugging-port` 原封不动跳过）；Windows 下仅修补直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的 `.lnk`（绝不改动 `wscript.exe` 等自定义包装启动器），且隔离 `--home` / `-HomeDir` 模式绝不触碰宿主机桌面、开始菜单、注册表与计划任务。**
3. **E2E 实机验收时绝不强制跳转用户正在使用的活动会话窗口，测试须使用隔离会话与 `switchBehavior: 'background'` 并在完成后归档清理。**
