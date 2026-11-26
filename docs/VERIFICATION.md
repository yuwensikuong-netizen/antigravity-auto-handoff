# `antigravity-auto-handoff` 全量单测与实机端到端验证报告

- **验证范围**: 跨平台语法检查（16 个 JS/MJS + Bash + PowerShell 5.1/7 AST）、全量单元测试（47 条用例）、跨模块接口一致性审计、Linux 实机安装部署与 CDP 胶囊/续跑验收、Windows 11 双运行时实机探测与中文+空格隔离路径端到端验收（含管道零挂起与零宿主机泄漏校验）。
- **验证结论**: **全部通过（PASS）**

---

## 1. 集成联调与接口对齐修复记录

在集成测试阶段对跨模块接口契约核查时，发现并闭环修复了以下 2 处接口一致性问题：

1. **`src/daemon/server.mjs` 参数名兼容修复**：
   - 现象：`bin/agy-handoff.mjs`（`trigger --cid`）与 `plugin/stop-hook.sh`（`notifyStop`）向 `/api/action` 发送 `conversationId`，但 `server.mjs` 原仅读取 `body.cid`。
   - 修复：已改为 `String(body.cid || body.conversationId || lastActiveCid || '').trim()`，CLI 与 Stop Hook 均已打通。
2. **`src/daemon/server.mjs` 手动触发尊重 `switchBehavior: 'background'`**：
   - 现象：`executeHandoffForCid` 原在 `manual: true` 时强制向 `pendingNavigateMap` 写入 `'navigate'`，会覆盖用户配置的 `'background'` 行为。
   - 修复：已改为 `switchBehaviorOverride || config.switchBehavior`，确保后台静默模式不会打断当前会话窗口。

---

## 2. 语法检查与全量单元测试（100% 通过）

执行命令：
```bash
npm run check && npm test
```

当前跨平台测试基线（`tests/core.test.mjs`、`tests/ui-daemon.test.mjs`、`tests/installer.test.mjs`、`tests/windows.test.mjs`）：
- **语法检查 (`npm run check`)**：`Checked 16 files`（0 错误）。
- **全量单测 (`npm test`)**：共 **`47`** 条测试用例（Windows 下在独立 Node `v24.22.3` 与 `Antigravity.exe` `ELECTRON_RUN_AS_NODE=1` 双运行时下均为 **`42 pass / 0 fail / 5 Linux-only skipped`**；Linux 下全量核心/UI/Linux 安装器用例通过，Windows 实机集成用例自动按平台跳过）。

Linux 首版单测基线记录（Node 22.13+）：
```text
> antigravity-auto-handoff@1.0.0 check
> node -e "..."

Checked 14 files

> antigravity-auto-handoff@1.0.0 test
> node --test tests/*.test.mjs

✔ config: getDataDir, loadConfig fallback, saveConfig clamping and atomic write
✔ ls-client: discoverLanguageServers filters dead PIDs and sorts by lsVersion & mtimeMs
✔ ls-client: RPC wrappers and dispatchNewConversation 3-tier fallback + model retry
✔ context-tracker: tail offset>0 fragment drop, CHECKPOINT reset, subagent dual check & RPC throttling
✔ handoff-builder: redactSecrets, transcript_full merge, carriedTail(3), modifiedFiles, git status & Dead Ends
✔ state-machine: 4-guard anti-loop, O_CREAT|O_EXCL lock & stale lock recovery, simulation, typing pause
✔ plugin manifest and hooks.json strictly enforce Prefix Cache safety (Stop hook only)
✔ stop-hook.sh always returns {} cleanly and notifies bridge when active
✔ install-linux.sh + uninstall-linux.sh end-to-end in isolated $HOME with proxy protection
✔ agy-handoff open-panel and trigger work against active bridge.json
✔ install-linux.sh auto-detects nvm node without AGY_NODE_BIN and preserves existing ~/.local/bin/node
✔ agy-handoff daemon --once, doctor --json, and status --json work in isolated $HOME
✔ chatbar-widget.js passes strict Trusted Types static audit (zero innerHTML/insertAdjacentHTML)
✔ chatbar-widget.js mounts standalone and coexists with #ag-live-metrics-pill via Shadow DOM
✔ DevToolsActivePort parsing & Hub target filtering enforce loopback HTTPS Hub pages
✔ WebSocketFrameDecoder & encodeWebSocketFrame handle small/16-bit/64-bit/fragmented/interleaved ping frames
✔ CdpWebSocketClient & injectChatbarWidget perform live WebSocket handshake, evaluate, and hot-reload
✔ startAutoHandoffDaemon enforces loopback CORS, PNA preflight, X-Handoff-Token auth, and zero token leaks
✔ renderStandalonePanelHtml produces zero-external-resource HTML and escapes script-breaking payloads
ℹ tests 19
ℹ pass 19
ℹ fail 0
```

---

## 3. Linux 实机部署与服务/代理安全核查

执行 `bash scripts/install-linux.sh` 真实安装后核查结果：

1. **`.desktop` 代理环境变量 100% 原封不动**：
   - `~/.local/share/applications/antigravity-app.desktop` 保留原样：
     `Exec=env HTTPS_PROXY=http://127.0.0.1:<proxy-port> HTTP_PROXY=http://127.0.0.1:<proxy-port> ... /opt/antigravity-app/antigravity --remote-debugging-port=0`
2. **双 `systemd --user` 服务共存运行正常**：
   - `systemctl --user is-active antigravity-codex-theme.service` -> `active`
   - `systemctl --user is-active antigravity-auto-handoff.service` -> `active`
3. **全链路体检 (`~/.local/bin/agy-handoff doctor --json`)**：
   - `ok: true`
   - `node`: 检测到本地 `Node 22.13+` 可执行路径
   - `languageServer`: 在线实例（端口与版本动态探测）
   - `agentapi`: 可用（`~/.gemini/antigravity/bin/agentapi` 或 `PATH`）
   - `cdp`: 检测到 `DevToolsActivePort` 并匹配 Hub 页面
   - `desktopEntry`: 已开启 CDP 调试参数且代理环境变量完好
   - `daemon`: 后台守护进程在线并监听本机回环桥接端口

---

## 4. 实机 CDP E2E 端到端验收 (`tests/e2e-live-verify.mjs`)

执行命令：
```bash
npm run test:e2e
```

实测结果摘要（全部断言通过，退出码 `0`）：

1. **聊天框内嵌胶囊挂载与上下文读取**：
   - 通过 CDP `DevToolsActivePort` 连接到本机 Hub 页面（`https://127.0.0.1:<port>/c/11111111-2222-4333-8444-555555555555`）。
   - `#ag-auto-handoff-pill` 成功以 Shadow DOM 挂载在 `#ag-live-metrics-pill` 同父级 `leftGroup` 正后方（`sameParent: true`, `nextToLivePill: true`, `healthy: true`），胶囊显示 `🔄 续接 85%`。
   - 真实读取当前会话快照（上下文占用百分比与轮次/累计缓存命中率）。
   - 模拟点击胶囊按钮，成功展开 `#ag-auto-handoff-popover` 中文控制面板，准确展示上下文占比、缓存命中率与接力代数，关闭按钮可正常收起面板。
2. **`simulate` 倒计时横幅与 `cancel` 取消恢复**：
   - 调用 `POST /api/action` (`action: 'simulate'`) 后，输入框正上方成功渲染 `#ag-auto-handoff-banner`，文本显示 `演练模式 · ⏳ 即将保存交接包并开新窗续跑（8s）`，并包含按钮 `["立即交接", "推迟 5 分钟", "取消本次"]`。
   - 点击 Shadow DOM 内【取消本次】后横幅立即卸载，`decision.simulationActive` 恢复为 `false`。
3. **隔离测试会话 `CreateConversation` 真实开新窗与归档清理**：
   - 构造隔离测试会话 `aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee`（含模拟测试密钥与 `Dead Ends` 错误），以 `switchBehavior: 'background'` 触发 `triggerNow`。
   - 成功通过 Tier 1 `ConversationService/CreateConversation`（`tier: "rpc"`）创建新会话 `99999999-8888-4777-8666-555555555555`，并生成脱敏交接归档文件（含 `[REDACTED]`，无明文密钥）。
   - 随后立即调用 `updateConversation(..., { archived: true })` 将测试新会话归档（`archived: true`），并清理临时测试目录与临时账本记录；同时实测确认活动会话页面未发生跳转。
4. **`open-panel` 本地网页控制台与鉴权校验**：
   - `agy-handoff open-panel --no-open --json` 返回有效 URL；携带正确 `uiToken` 访问 `/` 返回 HTTP `200` 且渲染完整中文控制台与绿灯体检表。
   - 无 token 或错误 token 访问 `/` 均返回 HTTP `401`；无 `X-Handoff-Token` 请求 `/api/doctor` 返回 HTTP `401`，携带正确 token 返回 HTTP `200`。

---

## 5. Windows 11 全链路实机与隔离端到端验证

在真实 Windows 11 宿主机（Windows PowerShell `5.1.26100.9818`、PowerShell `7.6.9`、独立 Node `v24.22.3` 与 Antigravity 内置 Electron 44.9.1 / Node `v24.22.0` 双运行时）上完成了两轮全链路深度验证：

1. **全量语法、AST 与编码不变量检查**：
   - JS/MJS 语法检查（Node `v24.22.3` 与 `ELECTRON_RUN_AS_NODE=1 Antigravity.exe` 双运行时 `--check`）：**`16 / 16` 全部通过**。
   - PowerShell AST 语法树校验（`scripts/install-windows.ps1` 与 `scripts/uninstall-windows.ps1`）：在 **Windows PowerShell 5.1** 与 **PowerShell 7.6.9** 下均为 **0 错误**，花括号严格平衡。
   - Linux 脚本零回归检查：`bash -n scripts/install-linux.sh scripts/uninstall-linux.sh plugin/stop-hook.sh 点我一键启动或设置.sh` 退出码 `0`。
   - `.gitattributes` 编码不变量核验：**`37 / 37`** 文件全部合规（`点我一键启动或设置.bat` 纯 ASCII + CRLF、`scripts/*.ps1` UTF-8 BOM + CRLF、`plugin/stop-hook.cmd` 纯 ASCII + CRLF、其余 `.mjs`/`.js`/`.sh`/`.json`/`.md`/`.yml` 均为无 BOM LF）。
2. **双运行时全量单元与 Windows 集成测试套件**：
   - 在独立 `node.exe`（`v24.22.3`）与内置 `Antigravity.exe`（`ELECTRON_RUN_AS_NODE=1`，Node `v24.22.0`）双运行时下执行全部 4 个测试文件：**`47 tests, 42 pass, 0 fail, 5 skipped`**（仅跳过 5 条 Linux 专属用例：`xclip`、`stop-hook.sh`、`install-linux.sh`）。
3. **管道重定向零挂起（`< 1.2s`）实证**：
   - 针对 Windows 下 `child_process.spawn(..., { detached: true, stdio: 'ignore' })` 因 `CreateProcessW(bInheritHandles=TRUE)` 继承父进程管道写端导致 `powershell.exe ... | Out-Host` / `2>&1 | Out-String` 永久挂起的问题，改为优先通过 `wscript.exe //B //Nologo` 执行 UTF-16LE BOM `.vbs`（`WScript.Shell.Run cmd, 0, False`，并以 PowerShell `Start-Process -WindowStyle Hidden` 兜底），彻底阻断句柄继承。
   - 严格计时实测 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -NoAutostart -OpenPanel -HomeDir <中文+空格临时目录> 2>&1 | Out-String`（`AGY_HANDOFF_NO_OPEN=1`）：自动探测 Node `v24.22.3` 耗时 **`1,158 ms`** 退出 `0`；零独立 Node `Antigravity.exe`（`ELECTRON_RUN_AS_NODE=1`）耗时 **`1,130 ms`** 退出 `0`；宿主机已安装快速路径耗时 **`542 ms`** 退出 `0`，卸载后测试守护进程 PID 干净终止。
4. **真实 Windows 宿主机诊断、任务栏快捷方式与 Antigravity 2.0 `v2.35.2` 界面验证**：
   - **工作区 URI 解码**：真实 `LanguageServer` 返回的 `file:///c:/...` URI 正确解码为 `c:\...`（`fs.existsSync === true`），同时保留 POSIX `file:///workspace/...` 兼容性。
   - **Tier 2 `agentapi.bat` 直连 `.exe` 解包**：真实 `agentapi.bat`（包装 `language_server.exe agentapi %*`）正确解包直连 `language_server.exe`，绕过 `cmd.exe` 换行截断、8191 字符上限与元字符风险；无法解包的自定义批处理安全回落 `cmd.exe /d /s /c call` 并带元字符/长度保护。
   - **任务栏固定图标（`TaskBar`）与包装快捷方式阴影检测（`skippedWrappers`）**：安装器与 `inspectLauncherEntry` 同步扫描桌面、开始菜单及 `%APPDATA%\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar`；直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的快捷方式自动补全 `--remote-debugging-port=0`，对 `wscript.exe` 等包装快捷方式绝不改写并归入 `skippedWrappers` 告警（当仅存在 `argv.json` 或桌面/任务栏快捷方式未带 CDP 参数时，`desktopEntry.ok` 如实返回 `false` 提示独立版桌面端不读取 `argv.json`）。
   - **`doctor` 运行中 `Antigravity.exe` 实时诊断与 7 行网页控制台体检表**：`runDoctorCheck` 通过只读 `inspectRunningAntigravityProcessWindows` 检测未携带 `--remote-debugging-port` 的运行中主进程（准确输出 PID 及“彻底退出含托盘后从带参数快捷方式重启”提示）；独立网页控制台升级为 7 行「绿灯环境体检表」，新增「聊天栏胶囊注入状态」实时展示 `lastCdpSync` 挂载数与注入错误详情。
   - **Antigravity 2.0 `v2.35.2` 响应式胶囊与分屏适配（`chatbar-widget.js` `v1.1.0`）**：精准过滤侧栏/子代理/语音悬浮输入框并优先聚焦分屏，支持 `.agy-composer-footer > div:first-child` 兜底挂载、分屏 `[data-testid="conversation-view"][data-cascade-id]` 会话 ID 提取、`ResizeObserver` 窄栏三级自适应缩写、深浅色类名识别、Shadow DOM `composedPath()` 与 `MutationObserver` rAF 节流。
5. **中文 + 空格隔离 `HomeDir` 端到端矩阵验收（零宿主机泄漏）**：
   - 覆盖 **Windows PowerShell 5.1（自动探测 Node）**、**PowerShell 7.6.9（自动探测 Node）**、以及 **Windows PowerShell 5.1 + `-NodeBin Antigravity.exe`（`ELECTRON_RUN_AS_NODE=1` 零独立 Node 路径）**：
     - `scripts\install-windows.ps1 -NoAutostart -HomeDir <中文+空格临时目录>` 正常生成 `agy-handoff.cmd`、`stop-hook.cmd`、`hooks.json`、`argv.json` 及 UTF-16LE BOM `.vbs`。
     - 安装生成的 `agy-handoff.cmd` 实测 `--version`（`1.0.0`）、`status --json`、`doctor --json`、`daemon --once`、`open-panel --no-open --json` 全部通过。
     - 按 `hooks.json` 实际命令（`cmd.exe /d /s /c ""...stop-hook.cmd""`）传入 CRLF JSON 标准输入并连接本地模拟 HTTP 服务，确认标准输出严格为 `{}` 并成功投递 `notifyStop`；仓库根目录 `plugin/stop-hook.cmd` 同步验证通过。
     - 通过 `wscript.exe //B` 静默执行生成的 UTF-16LE BOM `AntigravityAutoHandoffDaemon.vbs`，0 运行时报错并成功在隔离目录拉起守护进程写入 `bridge.json`；`uninstall-windows.ps1 -NoAutostart -PurgeData -Yes -HomeDir <中文+空格临时目录>` 精准停止隔离守护进程 PID 并彻底清理隔离目录。
   - **零宿主机泄漏实证**：测试前后对宿主机真实桌面、`Start Menu\Programs`、`Startup` 目录、`HKCU\...\Run`、`schtasks`、`~/.antigravity/argv.json`、插件目录及 `agy-handoff.cmd` 执行 SHA256 快照比对，**字节级 100% 完全一致**。

---

## 6. `v1.2.0` 原生设置侧边栏、零桌面快捷方式默认策略与自愈增强验证覆盖

针对 `v1.0.0` 正式版收口引入的以下改进，已在代码契约与对应测试套件中完成定向覆盖：

1. **原生 Antigravity 设置侧边栏页签（`chatbar-widget.js` `v1.2.0` + `tests/ui-daemon.test.mjs` + `tests/e2e-live-verify.mjs`）**：
   - 在 `[data-testid="settings-sidebar"]` 中紧邻 `#ag-settings-nav-btn`（`Codex 主题`）挂载 `#ag-handoff-settings-nav-btn` 与 Shadow DOM 面板 `#ag-auto-handoff-settings-pane`。
   - 单元测试校验与 `Codex 主题` 及原生设置按钮的互斥切换、`GET /api/doctor` 7 项绿灯体检渲染、`POST /api/config` 实时保存、`destroy()` 彻底清理及全文件零 `innerHTML` / `insertAdjacentHTML`（Trusted Types 安全）。
   - E2E 实机脚本支持打开设置弹窗验证 `#ag-handoff-settings-nav-btn` 与 `#ag-auto-handoff-settings-pane` 正常渲染「绿灯环境体检表」并干净关闭。
2. **静默 E2E 触发覆盖（`src/daemon/server.mjs` + `tests/windows.test.mjs` + `tests/e2e-live-verify.mjs`）**：
   - `executeHandoffForCid` 与 `POST /api/action`（`triggerNow`）新增可选布尔参数 `desktopNotify` 与 `copyToClipboard`；`tests/e2e-live-verify.mjs` 传入 `desktopNotify: false, copyToClipboard: false`，确保实机 E2E 验收真实创建并归档隔离会话时**不弹系统桌面通知、不覆盖用户剪贴板**。
3. **默认不污染桌面 + 遗留桌面快捷方式自动清理（`bin/agy-handoff.mjs` + `scripts/install-linux.sh` + `scripts/install-windows.ps1` + `tests/installer.test.mjs` + `tests/windows.test.mjs`）**：
   - 默认安装仅写入开始菜单 / Linux 应用菜单，不再在桌面创建图标，并自动移除已有的 `Antigravity 自动续接助手.desktop` / `.lnk`；仅在显式传入 `--with-desktop-shortcut`（CLI / Linux）或 `-WithDesktopShortcut`（Windows PowerShell）时创建桌面快捷方式。
4. **Windows `.lnk` 后台自愈与跨平台路径兼容（`src/daemon/server.mjs` + `src/core/ls-client.mjs` + `src/daemon/cdp-client.mjs`）**：
   - `server.mjs` 新增 5 分钟节流 `maybeAutoHealWindowsShortcuts()`，当 Antigravity 客户端升级覆盖了直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的 `.lnk` 时自动备份并恢复 `--remote-debugging-port=0`。
   - `unwrapWindowsBatchLauncher` 支持在 POSIX 路径下规范化 Windows 批处理反斜杠（`\\` -> `/`）；`resolveDevToolsActivePortPaths` 增加 `!isIsolatedHome` 护栏，防止隔离测试读取宿主机 `AGY_BROWSER_ACTIVE_PORT_FILE`。
