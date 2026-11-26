# Antigravity 自动续接助手（`antigravity-auto-handoff`）

[简体中文](./README.md) | [English](./README.en.md)

零外部依赖的 Antigravity 上下文监控与自动交接续跑助手（支持 **Windows / Linux / macOS**）：在**聊天框底部胶囊（`🔄 续接 85%`）**与**原生 Antigravity 设置侧边栏页签（`设置 -> 自动续接 v1.0.0`）**提供双端应用内控制，**100% 保护日常 Prefix Cache 命中率零损耗**，在上下文即将触顶时自动整理脱敏交接单、开启同项目同模型新窗口并携带最近对话无缝续跑。

---

## Windows 零基础一键双击使用（推荐）

不会敲命令行也能直接用，**全程无需手动安装 Node.js、全程无黑框闪窗、默认不污染桌面**：

1. **下载并解压**本项目（可直接前往 [GitHub Releases](https://github.com/yuwensikuong-netizen/antigravity-auto-handoff/releases/latest) 下载 `antigravity-auto-handoff-v1.0.0.zip`，或 `git clone` 到本地任意英文/中文目录）。
2. **直接双击根目录的 `点我一键启动或设置.bat`**：
   - **免装 Node.js**：如果电脑里没有安装 Node.js 22.13+，会自动复用 Antigravity 桌面端内置运行时（`ELECTRON_RUN_AS_NODE=1`）运行，零门槛开箱即用。
   - **零黑框后台守护 & 零桌面垃圾图标**：自动配置 UTF-16LE 静默 `.vbs` 启动器（无句柄继承泄漏，管道调用亦零挂起），注册登录自启（普通非管理员账户自动回退至 `HKCU\...\Run`），安装完成立即静默拉起后台守护进程，仅在**开始菜单**生成 **「Antigravity 自动续接助手」** 快捷方式（**默认不在桌面放置图标**，重新运行安装器还会自动清理历史遗留的桌面快捷方式；如确需桌面图标，可传入 `-WithDesktopShortcut`）。
   - **安全开启 CDP 通道**：自动为 `~/.antigravity/argv.json` 补全 `"remote-debugging-port": 9222`（保留 JSONC 注释与 `.bak` 备份），并仅对直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的桌面、开始菜单及**任务栏固定图标（`User Pinned\TaskBar`）** `.lnk` 快捷方式安全追加 `--remote-debugging-port=0`（绝不改动 `wscript.exe` 等自定义包装启动器；若发现包装快捷方式会自动提示补充参数，因为 Windows 独立版桌面端不读取 `argv.json`）。
3. **首次安装重要提示**：如果安装前 Antigravity 已经在运行，安装器会自动提示对应 PID——**首次安装后请彻底退出 Antigravity（包括右下角系统托盘图标），再从已补全参数的开始菜单/任务栏/桌面快捷方式重新打开一次**，即可立即激活聊天框底部胶囊 **`🔄 续接 85%`**（未安装主题插件的纯净环境下自适应显示 **`🟢 Ctx XX% · 缓存 XX% · 续接 85%`**）以及 Antigravity **「设置 -> 自动续接」** 原生页签。

### Windows 命令行安装 / 卸载（可选）

```powershell
# 手动触发安装并打开中文控制面板（默认不在桌面创建图标）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -OpenPanel

# 如希望额外在桌面创建快捷方式（可选）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -WithDesktopShortcut

# 标准卸载（停止后台守护进程，移除自启、插件与快捷方式，保留配置与交接存档）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-windows.ps1

# 彻底卸载（连同配置与交接归档目录一并删除）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-windows.ps1 -PurgeData -Yes
```

---

## Linux / macOS 快速上手

### 前置条件

- **Node.js**：`>= 22.13.0`（支持系统 Node 或 `nvm` 安装的 Node）
- **Antigravity**：支持通过 `--remote-debugging-port` 启动（Linux 安装脚本会自动安全检测）

### 方式一：克隆后一键安装（Linux 推荐）

```bash
git clone https://github.com/yuwensikuong-netizen/antigravity-auto-handoff.git
cd antigravity-auto-handoff
bash scripts/install-linux.sh

# 如希望额外在桌面创建快捷方式（默认仅写入应用菜单，并自动清理旧版桌面图标）
bash scripts/install-linux.sh --with-desktop-shortcut
```

### 方式二：零基础点开启动脚本

```bash
./点我一键启动或设置.sh
```

安装完成后**默认不在桌面放置图标**（并会自动清理历史遗留的桌面 `.desktop` 快捷方式，保持桌面清爽）。您可直接通过以下任意方式管理或打开控制台：
- 在 Antigravity 内点击聊天框底部胶囊 **`🔄 续接 85%`**，或打开 **「设置 -> 自动续接」** 原生侧边栏页签；
- 在系统应用菜单搜索 **「Antigravity 自动续接助手」**，或点击项目根目录生成的 **「点我一键启动或设置.desktop」**；
- 在终端运行 `agy-handoff open-panel`（若确实需要桌面图标，安装时追加 `--with-desktop-shortcut` 即可）。

> **安全承诺（不破坏现有环境）**：
> - Linux 安装脚本会检查 `~/.local/share/applications/antigravity-app.desktop`（或 `antigravity.desktop`）：若已有 `--remote-debugging-port` 则**原封不动跳过**；若需追加，会先生成 `.bak` 备份并完整保留 `env HTTPS_PROXY=...` 等代理参数。
> - Windows 安装脚本绝不会覆盖已有的 `--remote-debugging-port` 配置，仅修补目标直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的 `.lnk` 快捷方式（绝不改动 `wscript.exe` 等自定义脚本启动器），且修改 `.lnk` / `argv.json` 前均自动备份到 `backups/`。
> - **绝不终止或重启**您正在运行中的 Antigravity 主进程、`language_server` 或 `antigravity-codex-theme`。

### 系统与客户端升级韧性（App Update Resilience）

- **操作系统更新不受影响**：无论是 Windows 更新、Linux 内核/软件包升级还是 macOS 升级，用户配置与交接归档均保存在独立数据目录（`~/.gemini/antigravity/auto-handoff/`）中，守护进程与脚本不依赖任何系统私有二进制补丁。
- **Antigravity 客户端日常更新零维护**：本工具**从不修改官方 `app.asar` 文件**，所有聊天框胶囊与原生「设置 -> 自动续接」页签均通过 CDP 安全挂载并按 `WIDGET_VERSION` 自动热更新，因此 Antigravity 日常升级后无需重装本插件即可继续工作。
- **Windows 快捷方式自动自愈（`.lnk` Auto-Heal）**：在 Windows 上，若 Antigravity 客户端安装程序升级后覆盖了桌面、开始菜单或任务栏的直接 `.lnk` 快捷方式（导致启动参数 `--remote-debugging-port=0` 丢失），后台守护进程会在常规轮询中（每 5 分钟节流检测一次）自动备份并重新补全直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的 `.lnk` 参数（绝不触碰自定义 `wscript.exe` 包装器），下次启动 Antigravity 即自动恢复。

### macOS 使用说明

macOS 支持直接通过 `node bin/agy-handoff.mjs` 运行核心 CLI（`open-panel`、`doctor`、`status`、`trigger`、`daemon`），自动支持 `~/Library/Application Support/Antigravity/DevToolsActivePort`、`~/.antigravity/argv.json`、剪贴板 `pbcopy` 与系统通知 `osascript`。

---

## 核心特性

1. **双端应用内控制：聊天框底栏胶囊 + 原生「设置 -> 自动续接」侧边栏页签**
   - 通过本机 `DevToolsActivePort` 或 `argv.json` CDP 端口（支持 Stable 与 Insiders，兼容 `https://127.0.0.1` 与 `vscode-file://` Workbench 模式），用纯 Node 原生 WebSocket（零 npm 依赖）将 UI 挂载到 Antigravity 窗口内，全量使用 `document.createElement` + `textContent`（**零 `innerHTML` / `insertAdjacentHTML`**，100% 兼容 Trusted Types）。
   - **聊天框底栏胶囊（支持 Antigravity 2.0 分屏与窄栏自适应）**：
     - 与 `antigravity-codex-theme` 共存时，紧随 `#ag-live-metrics-pill` 展示紧凑胶囊：`🔄 续接 85%`。
     - 在未安装主题插件的纯净环境下独立运行，基于 `ResizeObserver` 按工具栏宽度三级自适应展示（宽栏 `🟢 Ctx XX% · 缓存 XX% · 续接 85%`、窄栏自动缩写且完整指标保留在悬停提示中），并支持分屏 `[data-testid="conversation-view"][data-cascade-id]` 精准提取当前会话。
     - 点击胶囊展开快捷中文悬浮面板（`#ag-auto-handoff-popover`），达到阈值时弹出带倒计时的悬浮横幅（`#ag-auto-handoff-banner`），支持【立即交接】【推迟 5 分钟】【取消本次】。
   - **原生 Antigravity 设置侧边栏页签（`设置 -> 自动续接 v1.0.0`）**：
     - 直接挂载在 Antigravity 原生设置侧边栏中，紧邻 **`Codex 主题`**（`#ag-settings-nav-btn`），与原生设置页签及 `Codex 主题` 互斥切换、互不干扰。
     - 无需跳出编辑器即可在 Shadow DOM 面板内完成全部管理：实时上下文进度条与缓存命中率、手动操作（立即开新窗续跑 / 模拟 8 秒倒计时 / 仅复制交接单）、完整阈值滑块与开关（触发模式、新窗口打开方式、提醒线、交接线、倒计时、熔断代数、剪贴板与桌面通知）、**7 项绿灯环境体检表**、**最近交接记录**，以及一键跳转独立网页控制台。
2. **100% 保护日常 Prefix Cache（零注入 Stop Hook）**
   - 日常监控完全采用旁路增量读取（`transcript.jsonl` 尾部增量 + `LanguageServerService` 按 `stepCount` 节流校准）。
   - 仅注册轻量级 `Stop` Hook（Windows 使用 `stop-hook.cmd` + `stop-hook.mjs`，Linux 使用 `stop-hook.sh`，永远向标准输出返回 `{}`），**绝不注册会向对话注入系统消息的 `PreInvocation` Hook**，确保日常缓存命中率零损耗。
   - 新窗口在相同 `projectId` 与相同 `model` 下发送结构固定的脱敏交接包（含目标、最近 3 轮原话尾巴、变更文件与 `git status`、失败死胡同 `Dead Ends`），第 2 步起即可快速恢复高缓存命中率。
3. **四重防死循环与防并发护栏**
   - **原子锁 + 消费账本**：基于 `O_CREAT | O_EXCL` 单会话文件锁与 `ledger.json` 账本，防止重复触发与连点竞态（超过 120s 的僵尸锁自动回收）。
   - **主/子代理精确隔离**：双重校验 `GetConversation.metadata.parentConversationId` 与 `transcript.jsonl` 首行 `USER_INPUT`，子代理与 `/swarm` 工人永不越权开窗。
   - **等待回合收尾 + 打字暂停**：模型仍在生成（`RUN_STATE_RUNNING`）时显示“待本轮收尾后续接”；检测到输入框正在打字时自动暂停倒计时。
   - **净空门槛 + 连续熔断**：接力子会话设有 `floorTokens + 40,000` 净空门槛；连续无人接管自动接力达 `maxChainDepth`（默认 `2` 次）自动熔断刹车。
4. **三级高可靠开窗调度**
   - **Tier 1**：原生 `ConversationService/CreateConversation`（若自定义模型名报错则自动去掉 `model` 字段降级重试一次）。
   - **Tier 2**：自动探测本地 `agentapi`（Windows 支持 `agentapi.exe` / `.cmd` / `.bat`；对包装 `.exe` 的 `.bat`/`.cmd` 自动解包直连目标 `.exe` 以支持多行 Markdown 与超长 Prompt，无法解包时安全回落 `cmd.exe /d /s /c call` 并剥离 `ELECTRON_RUN_AS_NODE`）。
   - **Tier 3**：自动写入系统剪贴板（Windows UTF-8 PowerShell `Set-Clipboard` / `clip.exe`、macOS `pbcopy`、Linux `xclip` / `wl-copy` / `xsel`）并发送桌面通知兜底。
5. **独立中文网页控制台 + 全链路实时体检**
   - `agy-handoff open-panel` 一键拉起带鉴权 `uiToken` 的本地网页控制台，零基础用户也能可视化调参、查看 7 行环境绿灯体检表（`Node.js`、`LanguageServer`、`agentapi`、`CDP 通道与运行中进程参数诊断`、`聊天栏胶囊注入状态`、`桌面/任务栏启动器与代理配置`、`后台守护进程`）与历史交接记录。

---

## 配置项说明

配置文件位于 `~/.gemini/antigravity/auto-handoff/config.json`（Windows 为 `%USERPROFILE%\.gemini\antigravity\auto-handoff\config.json`，均可通过环境变量 `AGY_HANDOFF_HOME` 自定义数据目录）。您也可以直接在网页控制台或聊天框悬浮面板中调整，所有修改均通过临时文件 + `renameSync` 原子写入：

| 配置项 | 类型 | 默认值 | 取值范围 / 可选值 | 说明 |
| --- | --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | `true` / `false` | 自动监控与续接总开关 |
| `mode` | `string` | `'auto'` | `'auto'` / `'notify'` | `'auto'` 达阈值倒计时后自动开新窗；`'notify'` 仅提醒不自动开窗 |
| `warnPercent` | `number` | `75` | `5 ~ 95`（自动约束 `<= handoffPercent - 5`） | 预警提醒阈值（%） |
| `handoffPercent` | `number` | `85` | `10 ~ 98` | 触发自动交接阈值（%） |
| `countdownSec` | `number` | `8` | `3 ~ 60`（整数） | 自动开窗前的倒计时秒数 |
| `switchBehavior` | `string` | `'navigate'` | `'navigate'` / `'background'` | 开新窗后自动跳转到新会话或后台静默创建 |
| `maxChainDepth` | `number` | `2` | `1 ~ 10`（整数） | 连续无人接管自动接力的最大代数（达到后熔断） |
| `copyToClipboard` | `boolean` | `true` | `true` / `false` | 触发交接时同步将交接单写入剪贴板备份 |
| `desktopNotify` | `boolean` | `true` | `true` / `false` | 触发交接或熔断时发送桌面通知 |

---

## CLI 命令行参考

安装后可通过 `~/.local/bin/agy-handoff`（Windows 为 `%USERPROFILE%\.local\bin\agy-handoff.cmd`，安装器会自动加入用户 `PATH`）使用以下命令：

```bash
agy-handoff open-panel                 # 打开独立中文网页控制台（自动按需拉起守护进程）
agy-handoff open-panel --no-open       # 仅输出带鉴权 Token 的控制台 URL
agy-handoff doctor                     # 执行 6 项全链路环境体检（支持 --json）
agy-handoff status                     # 查看守护进程与配置状态（支持 --cid <ID> 和 --json）
agy-handoff trigger --simulate         # 模拟 8 秒倒计时横幅预览效果（不真正开新窗）
agy-handoff trigger --cid <会话ID>     # 立即整理交接单并开启新窗口（支持 --copy-only / --cancel / --snooze）
agy-handoff install                    # 跨平台一键部署环境（默认不创建桌面图标，可加 --with-desktop-shortcut）
agy-handoff uninstall                  # 干净卸载服务、插件与快捷方式（保留配置与归档）
agy-handoff --version                  # 查看当前版本号
```

---

## 架构概览

```text
antigravity-auto-handoff/
├── bin/
│   └── agy-handoff.mjs          # 跨平台 CLI 入口（daemon / open-panel / doctor / status / trigger / install / uninstall）
├── plugin/
│   ├── plugin.json              # 原生插件清单
│   ├── hooks.json               # 仅注册 Stop Hook（绝无 PreInvocation）
│   ├── stop-hook.sh             # Linux/macOS 轻量级回合结束通知脚本（永远返回 {}）
│   ├── stop-hook.mjs            # 跨平台零依赖 Node Stop Hook（兼容 CRLF stdin）
│   └── stop-hook.cmd            # Windows Stop Hook 包装脚本
├── scripts/
│   ├── install-windows.ps1      # Windows 一键安装脚本（自动探测 Node / Antigravity 内置运行时，UTF-8 BOM + CRLF）
│   ├── uninstall-windows.ps1    # Windows 干净卸载脚本（支持无 Node 纯 PowerShell 清理）
│   ├── install-linux.sh         # Linux 一键安装脚本（systemd --user + 代理保护）
│   └── uninstall-linux.sh       # Linux 干净卸载脚本
├── src/
│   ├── core/                    # 零依赖核心引擎（配置、LS 客户端、上下文追踪、交接包构建与脱敏、状态机）
│   ├── daemon/                  # 纯 Node RFC 6455 CDP 客户端 & 本地鉴权 HTTP 桥接守护进程
│   └── ui/                      # Shadow DOM 聊天框胶囊/悬浮面板 & 独立中文网页控制台
├── docs/
│   ├── ARCHITECTURE.md          # 完整架构与接口契约文档
│   └── VERIFICATION.md          # 单测与端到端验证报告
├── tests/                       # 单元测试、UI/Daemon 测试、安装器隔离测试、Windows 测试与 E2E 验证脚本
├── 点我一键启动或设置.bat        # Windows 零基础一键双击启动/安装脚本（纯 ASCII + CRLF）
└── 点我一键启动或设置.sh         # Linux 零基础一键启动/安装脚本
```

更多细节请参阅：
- [架构设计与接口契约 (docs/ARCHITECTURE.md)](./docs/ARCHITECTURE.md)
- [测试与实机验证报告 (docs/VERIFICATION.md)](./docs/VERIFICATION.md)

---

## 常见问题（FAQ）

1. **Windows 电脑没有安装 Node.js 也能用吗？**
   可以！只要安装了 Antigravity 桌面客户端，`点我一键启动或设置.bat` 会自动通过 `ELECTRON_RUN_AS_NODE=1` 复用 Antigravity 内置运行时，无需手动装 Node.js。
2. **Windows 首次安装后聊天框还没出现胶囊怎么办？**
   Windows 独立版 `Antigravity.exe` 不会读取 `argv.json`，必须通过带 `--remote-debugging-port=0` 的快捷方式启动。若安装前 Antigravity 已经打开，请彻底退出 Antigravity（包括右下角系统托盘图标）并从桌面、任务栏或开始菜单快捷方式重新打开一次（也可运行 `agy-handoff doctor` 查看实时进程诊断），胶囊就会立即挂载。
3. **开启监控会降低 Prefix Cache 命中率吗？**
   不会。插件仅使用轻量级 `Stop` Hook（永远返回 `{}`），日常采样全部通过旁路读取 `transcript.jsonl` 增量尾部与 `LanguageServerService` 接口完成，绝不向当前上下文注入任何隐藏文本。
4. **安装会覆盖我的代理配置或重启 Antigravity 吗？**
   不会。Linux 安装脚本检测到 `.desktop` 文件中已有 `--remote-debugging-port` 时会原封不动跳过；即使需要追加参数也会先做 `.bak` 备份并完整保留原有的 `HTTPS_PROXY` 等环境变量。Windows 也会先备份到 `backups/`，且绝不会 `kill` 或重启正在运行的 IDE 进程。
5. **子代理或 `/swarm` 多代理任务会被误触自动开新窗吗？**
   不会。系统会同时核验 `GetConversation.metadata.parentConversationId` 以及 `transcript.jsonl` 首行是否包含 `USER_INPUT`，任何子代理或后台协作工人都会被精确隔离在 `subagent_blocked` 状态。
6. **同时安装了 `antigravity-codex-theme` 会冲突吗？**
   不会，两者完全独立运行且可并排共存。检测到 `#ag-live-metrics-pill` 时会自动切换为紧凑胶囊；在「设置」侧边栏中，「自动续接」与「Codex 主题」页签也会并排显示并互斥切换，互不遮挡。
7. **为什么安装后桌面上没有出现「Antigravity 自动续接助手」图标？**
   为保持桌面清爽，默认仅在开始菜单（Windows）或系统应用菜单（Linux）创建入口，同时可直接在 Antigravity「设置 -> 自动续接」、聊天框胶囊或终端 `agy-handoff open-panel` 中打开设置；重新运行安装器还会自动清理旧版桌面图标。如确需桌面图标，安装时传入 `--with-desktop-shortcut`（Linux/CLI）或 `-WithDesktopShortcut`（Windows）即可。
8. **系统或 Antigravity 客户端升级后会失效吗？**
   操作系统升级不会影响本工具；Antigravity 客户端日常更新由于我们**从不修改官方 `app.asar`**，插件与设置页签均可直接继续生效。在 Windows 上若 Antigravity 安装器升级时重置了直接指向 `.exe` 的 `.lnk` 启动参数，后台守护进程也会每 5 分钟自动检测并自愈补全 `--remote-debugging-port=0`。

---

## 干净卸载

随时可一键卸载，绝不删除您的 `antigravity-app.desktop` / 原版 Antigravity 快捷方式或 `antigravity-codex-theme`：

### Windows 卸载

```powershell
# 标准卸载（保留用户配置与交接存档）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-windows.ps1

# 连同配置与历史交接存档一并彻底清除
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-windows.ps1 -PurgeData -Yes
```

### Linux 卸载

```bash
# 标准卸载（停止服务并移除插件与快捷方式，保留您的配置与历史交接存档）
agy-handoff uninstall

# 连同配置与历史交接存档一并彻底清除
agy-handoff uninstall --purge-data

# 若 ~/.local/bin 不在 PATH 中，也可直接执行仓库脚本：
bash scripts/uninstall-linux.sh
```

---

## 开发者自检

```bash
npm run check
bash -n scripts/*.sh plugin/*.sh 点我一键启动或设置.sh   # Unix
npm test
```

## License

[MIT](./LICENSE)
