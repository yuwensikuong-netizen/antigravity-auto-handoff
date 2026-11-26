<div align="center">

<h1>Antigravity 自动续接助手</h1>

<p><strong>零外部依赖的 Google Antigravity 实时上下文监控、双端应用内控制与无损自动开新窗续跑插件</strong></p>

<p>
  <a href="#windows-零基础一键双击使用">Windows 一键安装</a> ·
  <a href="#linux-与-macos-快速上手">Linux / macOS</a> ·
  <a href="#核心特性">核心特性</a> ·
  <a href="#配置项说明">配置说明</a> ·
  <a href="#cli-命令行参考">CLI 命令</a> ·
  <a href="#致谢">致谢</a> ·
  <a href="#免责协议">免责协议</a> ·
  <a href="./README.en.md">English</a>
</p>

<p>
  不修改官方 <code>app.asar</code>，仅通过旁路采样与纯 <code>Stop</code> Hook <strong>100% 保护日常 Prefix Cache 命中率零损耗</strong>；<br>
  在<strong>聊天框底栏胶囊</strong>与<strong>原生设置侧边栏（设置 → 自动续接）</strong>提供双端应用内控制，上下文触顶时自动整理脱敏交接单并同项目同模型无缝续跑。
</p>

<p>
  <a href="https://github.com/yuwensikuong-netizen/antigravity-auto-handoff/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/yuwensikuong-netizen/antigravity-auto-handoff/ci.yml?branch=main&label=CI&labelColor=363636&logo=githubactions&logoColor=white" alt="CI"></a>
  <a href="https://github.com/yuwensikuong-netizen/antigravity-auto-handoff/releases/latest"><img src="https://img.shields.io/static/v1?label=release&message=v1.0.0&color=2B7FFF&labelColor=363636" alt="Release v1.0.0"></a>
  <img src="https://img.shields.io/static/v1?label=Node.js&message=%3E%3D%2022.13.0&color=339933&labelColor=363636&logo=nodedotjs&logoColor=white" alt="Node.js >= 22.13.0">
  <img src="https://img.shields.io/static/v1?label=platform&message=Windows%20%C2%B7%20Linux%20%C2%B7%20macOS&color=4B5563&labelColor=363636" alt="Windows · Linux · macOS">
  <a href="./LICENSE"><img src="https://img.shields.io/static/v1?label=license&message=MIT&color=10B981&labelColor=363636" alt="MIT License"></a>
</p>

<p>
  <a href="#windows-零基础一键双击使用"><img src="https://img.shields.io/static/v1?label=WINDOWS&message=ONE-CLICK%20BAT&color=2B7FFF&style=for-the-badge&labelColor=181818&logo=windows&logoColor=white" alt="Windows One-Click"></a>
  <a href="#linux-与-macos-快速上手"><img src="https://img.shields.io/static/v1?label=LINUX%20%2F%20MACOS&message=QUICK%20START&color=0D9488&style=for-the-badge&labelColor=181818&logo=gnubash&logoColor=white" alt="Linux and macOS Quick Start"></a>
  <a href="#致谢"><img src="https://img.shields.io/static/v1?label=CREDITS&message=GEMINI%20%2B%2019%20REPOS&color=6366F1&style=for-the-badge&labelColor=181818&logo=googlegemini&logoColor=white" alt="Acknowledgments"></a>
  <a href="#免责协议"><img src="https://img.shields.io/static/v1?label=NOTICE&message=DISCLAIMER&color=475569&style=for-the-badge&labelColor=181818" alt="Disclaimer"></a>
</p>

</div>

---

| 能力模块 | 核心亮点 | 安全与体验保障 |
| :--- | :--- | :--- |
| **双端应用内控制** | 聊天框底栏自适应胶囊（`🔄 续接 85%`）+ 原生侧边栏页签（**设置 → 自动续接 v1.0.0**），含实时 KPI 卡片与动画开关 | 零 `innerHTML`、100% Trusted Types 与 Shadow DOM 隔离，与 `antigravity-codex-theme` 和谐共存 |
| **Prefix Cache 零损耗** | 旁路增量读取 `transcript.jsonl` + `LanguageServerService` 按 `stepCount` 节流校准，仅注册返回 `{}` 的轻量 `Stop` Hook | 绝不注册注入提示词的 `PreInvocation` Hook，日常缓存命中率零损耗 |
| **精准模型锁定与顺号接力** | 动态映射 LS 模型目录，免疫 Plan & Execute 卸载与影子模型干扰；自动单调递增顺号（`[续接 #1]`、`[续接 #2]`…，不叠 `[续接] [续接]`）并携带 `carriedTail(3)` 与 `Dead Ends` | 内置密钥正则脱敏；`CreateConversation` → `agentapi` → 剪贴板 + 桌面通知三级兜底，并核验新会话模型锁定状态 |
| **四重防死循环护栏** | `O_CREAT \| O_EXCL` 单会话原子锁 + 双重主/子代理隔离 + 回合收尾与打字暂停 + `floor + 40,000` 净空与熔断代数 | `/swarm` 工人与子代理永不误触，杜绝连环套娃开窗 |
| **跨平台与升级韧性** | Windows 零基础双击 `.bat`（免装 Node.js、`IShellLinkW` 全 Unicode `.lnk` 支持）与 Linux/macOS 原生脚本 | 不修改官方 `app.asar`；Windows 后台每 5 分钟自动自愈被升级覆盖的 `.lnk` CDP 参数 |

---

## Windows 零基础一键双击使用

不会敲命令行也能直接用，**全程无需手动安装 Node.js、全程无黑框闪窗、默认不污染桌面、原生兼容中文用户名与路径**：

1. **下载并解压**本项目（可直接前往 [GitHub Releases](https://github.com/yuwensikuong-netizen/antigravity-auto-handoff/releases/latest) 下载 `antigravity-auto-handoff-v1.0.0.zip`，或 `git clone` 到本地任意英文/中文目录）。
2. **直接双击根目录的 `点我一键启动或设置.bat`**：
   - **免装 Node.js**：如果电脑里没有安装 Node.js 22.13+，会自动复用 Antigravity 桌面端内置运行时（`ELECTRON_RUN_AS_NODE=1`）运行，零门槛开箱即用。
   - **零黑框后台守护 & 零桌面垃圾图标**：自动配置 UTF-16LE 静默 `.vbs` 启动器（无句柄继承泄漏，管道调用亦零挂起），注册登录自启（普通非管理员账户自动回退至 `HKCU\...\Run`），安装完成立即静默拉起后台守护进程，仅在**开始菜单**生成 **「Antigravity 自动续接助手」** 快捷方式（**默认不在桌面放置图标**，重新运行安装器还会自动清理历史遗留的桌面快捷方式；如确需桌面图标，可传入 `-WithDesktopShortcut`）。
   - **全 Unicode 安全开启 CDP 通道（`IShellLinkW`）**：自动为 `~/.antigravity/argv.json` 补全 `"remote-debugging-port": 9222`（保留 JSONC 注释与 `.bak` 备份）；读取/修补/创建 Windows `.lnk` 快捷方式全面改用 .NET COM `CLSID_ShellLink` + `IShellLinkW` + `IPersistFile`（UTF-16 `LPWStr`，彻底解决旧版 `WScript.Shell` 在英文系统区域下损坏中文用户名或中文目录路径的问题，并显式释放 COM 句柄防止 `EBUSY`），且仅对直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的桌面、开始菜单及**任务栏固定图标（`User Pinned\TaskBar`）** `.lnk` 快捷方式安全追加 `--remote-debugging-port=0`（绝不改动 `wscript.exe` 等自定义包装启动器）。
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

## Linux 与 macOS 快速上手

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

> [!TIP]
> **安全承诺（不破坏现有环境）**：
> - Linux 安装脚本会检查 `~/.local/share/applications/antigravity-app.desktop`（或 `antigravity.desktop`）：若已有 `--remote-debugging-port` 则**原封不动跳过**；若需追加，会先生成 `.bak` 备份并完整保留 `env HTTPS_PROXY=...` 等代理参数。
> - Windows 安装脚本绝不会覆盖已有的 `--remote-debugging-port` 配置，仅通过 `IShellLinkW` 安全修补目标直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的 `.lnk` 快捷方式（绝不改动 `wscript.exe` 等自定义脚本启动器），且修改 `.lnk` / `argv.json` 前均自动备份到 `backups/`。
> - **绝不终止或重启**您正在运行中的 Antigravity 主进程、`language_server` 或 `antigravity-codex-theme`。

### 系统与客户端升级韧性（App Update Resilience）

- **操作系统更新不受影响**：无论是 Windows 更新、Linux 内核/软件包升级还是 macOS 升级，用户配置与交接归档均保存在独立数据目录（`~/.gemini/antigravity/auto-handoff/`）中，守护进程与脚本不依赖任何系统私有二进制补丁。
- **Antigravity 客户端日常更新零维护**：本工具**从不修改官方 `app.asar` 文件**，所有聊天框胶囊与原生「设置 -> 自动续接」页签均通过 CDP 安全挂载并按 `WIDGET_VERSION` 自动热更新，因此 Antigravity 日常升级后无需重装本插件即可继续工作。
- **Windows 快捷方式自动自愈（`.lnk` Auto-Heal）**：在 Windows 上，若 Antigravity 客户端安装程序升级后覆盖了桌面、开始菜单或任务栏的直接 `.lnk` 快捷方式（导致启动参数 `--remote-debugging-port=0` 丢失），后台守护进程会在常规轮询中（每 5 分钟节流检测一次）通过 Unicode 安全的 `IShellLinkW` 自动备份并重新补全直接指向 `Antigravity.exe` / `Antigravity - Insiders.exe` 的 `.lnk` 参数（绝不触碰自定义 `wscript.exe` 包装器），下次启动 Antigravity 即自动恢复。

### macOS 使用说明

macOS 支持直接通过 `node bin/agy-handoff.mjs` 运行核心 CLI（`open-panel`、`doctor`、`status`、`trigger`、`daemon`），自动支持 `~/Library/Application Support/Antigravity/DevToolsActivePort`、`~/.antigravity/argv.json`、剪贴板 `pbcopy` 与系统通知 `osascript`。

---

## 核心特性

1. **双端应用内控制：聊天框底栏胶囊 + 原生「设置 -> 自动续接」侧边栏页签**
   - 通过本机 `DevToolsActivePort` 或 `argv.json` CDP 端口（支持 Stable 与 Insiders，兼容 `https://127.0.0.1` 与 `vscode-file://` Workbench 模式），用纯 Node 原生 WebSocket（零 npm 依赖）将 UI 挂载到 Antigravity 窗口内，全量使用 `document.createElement` / `createElementNS` + `textContent`（**零 `innerHTML` / `insertAdjacentHTML`**，100% 兼容 Trusted Types）。
   - **聊天框底栏胶囊（支持 Antigravity 2.0 分屏与窄栏自适应）**：
     - 与 `antigravity-codex-theme` 共存时，紧随 `#ag-live-metrics-pill` 展示紧凑胶囊：`🔄 续接 85%`。
     - 在未安装主题插件的纯净环境下独立运行，基于 `ResizeObserver` 按工具栏宽度三级自适应展示（宽栏 `🟢 Ctx XX% · 缓存 XX% · 续接 85%`、窄栏自动缩写且完整指标保留在悬停提示中），并支持分屏 `[data-testid="conversation-view"][data-cascade-id]` 精准提取当前会话。
     - 点击胶囊展开精致中文悬浮面板（`#ag-auto-handoff-popover`），内置动画胶囊开关与实时状态；达到阈值时弹出带倒计时的悬浮横幅（`#ag-auto-handoff-banner`），支持【立即交接】【推迟 5 分钟】【取消本次】。
   - **原生 Antigravity 设置侧边栏页签（`设置 -> 自动续接 v1.0.0`）**：
     - 直接挂载在 Antigravity 原生设置侧边栏中，紧邻 **`Codex 主题`**（`#ag-settings-nav-btn`），与原生设置页签及 `Codex 主题` 互斥切换、互不干扰，同时完整适配浅色与深色主题。
     - 无需跳出编辑器即可在 Shadow DOM 面板内完成全部管理：3 列迷你 KPI 实时状态卡（上下文占用 / Prefix 缓存命中 / 接力顺号与当前模型）、渐变进度条、手动操作（立即开新窗续跑 / 模拟 8 秒倒计时 / 仅复制交接单）、动画胶囊开关与滑块控制（触发模式、新窗口打开方式、提醒线、交接线、倒计时、熔断代数、剪贴板与桌面通知）、**7 项绿灯环境体检表**、带 **`续接 #N`** 徽章与标题的**最近交接记录**、**关于/致谢与免责声明**卡片，以及一键跳转独立网页控制台。
2. **100% 保护日常 Prefix Cache（零注入 Stop Hook）**
   - 日常监控完全采用旁路增量读取（`transcript.jsonl` 尾部增量 + `LanguageServerService` 按 `stepCount` 节流校准）。
   - 仅注册轻量级 `Stop` Hook（Windows 使用 `stop-hook.cmd` + `stop-hook.mjs`，Linux 使用 `stop-hook.sh`，永远向标准输出返回 `{}`），**绝不注册会向对话注入系统消息的 `PreInvocation` Hook**，确保日常缓存命中率零损耗。
   - 新窗口在相同 `projectId` 与**原会话精确模型**下发送结构固定的脱敏交接包（含目标、最近 3 轮原话尾巴、变更文件与 `git status`、失败死胡同 `Dead Ends`），第 2 步起即可快速恢复高缓存命中率。
3. **四重防死循环与防并发护栏**
   - **原子锁 + 消费账本**：基于 `O_CREAT | O_EXCL` 单会话文件锁与 `ledger.json` 账本，防止重复触发与连点竞态（超过 120s 的僵尸锁自动回收）。
   - **主/子代理精确隔离**：双重校验 `GetConversation.metadata.parentConversationId` 与 `transcript.jsonl` 首行 `USER_INPUT`，子代理与 `/swarm` 工人永不越权开窗。
   - **等待回合收尾 + 打字暂停**：模型仍在生成（`RUN_STATE_RUNNING`）时显示“待本轮收尾后续接”；检测到输入框正在打字时自动暂停倒计时。
   - **净空门槛 + 连续熔断 + 单调续接顺号**：接力子会话设有 `floorTokens + 40,000` 净空门槛；连续无人接管自动接力达 `maxChainDepth`（默认 `2` 次）自动熔断刹车；同时独立维护**单调递增的续接顺号 `handoffNumber`**（`[续接 #1]`、`[续接 #2]`、`[续接 #3]`…），与无人防死循环计数 `chainDepth` 严格解耦——人工回复会重置 `chainDepth`，但新窗标题、交接单头（`# [auto-handoff #N]`）与历史卡片徽章始终顺号递增，并自动剥离旧前缀，绝不出现 `[续接] [续接]` 堆叠混淆。
4. **精准模型锁定与三级高可靠开窗调度**
   - **动态模型解析与防降级锁定**：结合 `GetCascadeModelConfigData` 动态模型目录、`GetCascadeTrajectory`、`USER_INPUT.userConfig.plannerConfig.planModel` 与全量日志 `<USER_SETTINGS_CHANGE>`（`Model Selection`），精准识别用户当前选定模型及思考档位（如 `High` / `XHigh`），**免疫 Plan & Execute 执行卸载模型与内部影子压缩模型（`flash-lite` 等）干扰**，跨代接力与中途切模型均不丢档。
   - **Tier 1**：原生 `ConversationService/CreateConversation`，按规范候选顺序尝试 `[modelId, modelEnum]`，并通过 `GetCascadeTrajectory` 复核新会话实际锁定模型（暴露 `requestedModel` / `effectiveModel` / `modelVerified` / `modelWarning`，杜绝静默退回默认最简模型）。
   - **Tier 2**：自动探测本地 `agentapi`（同样沿用规范模型候选；Windows 支持 `agentapi.exe` / `.cmd` / `.bat`，对包装 `.exe` 的 `.bat`/`.cmd` 自动解包直连目标 `.exe` 以支持多行 Markdown 与超长 Prompt，无法解包时安全回落 `cmd.exe /d /s /c call` 并剥离 `ELECTRON_RUN_AS_NODE`）。
   - **Tier 3**：自动写入系统剪贴板（Windows UTF-8 PowerShell `Set-Clipboard` / `clip.exe`、macOS `pbcopy`、Linux `xclip` / `wl-copy` / `xsel`）并发送桌面通知兜底。
5. **现代中文网页控制台 + 全链路实时体检**
   - `agy-handoff open-panel` 一键拉起零外部资源、带鉴权 `uiToken` 与昼夜主题切换的本地网页控制台：顶部 4 列实时会话遥测概览卡（上下文占比带阈值刻度渐变进度条、缓存命中率、当前模型、3 秒自动刷新与一键触发/模拟）、动画胶囊开关参数设置与 7 行绿灯环境体检表（`Node.js`、`LanguageServer`、`agentapi`、`CDP 通道与运行中进程参数诊断`、`聊天栏胶囊注入状态`、`桌面/任务栏启动器与代理配置`、`后台守护进程`）、历史交接链以及底部开源致谢与免责声明。

---

## 配置项说明

配置文件位于 `~/.gemini/antigravity/auto-handoff/config.json`（Windows 为 `%USERPROFILE%\.gemini\antigravity\auto-handoff\config.json`，均可通过环境变量 `AGY_HANDOFF_HOME` 自定义数据目录）。您也可以直接在网页控制台、聊天框悬浮面板或「设置 -> 自动续接」页签中调整，所有修改均通过临时文件 + `renameSync` 原子写入：

| 配置项 | 类型 | 默认值 | 取值范围 / 可选值 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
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
agy-handoff doctor                     # 执行全链路环境体检（支持 --json）
agy-handoff status                     # 查看守护进程、当前模型与配置状态（支持 --cid <ID> 和 --json）
agy-handoff trigger --simulate         # 模拟 8 秒倒计时横幅预览效果（不真正开新窗）
agy-handoff trigger --cid <会话ID>     # 立即整理交接单并开启新窗口（支持 --copy-only / --cancel / --snooze）
agy-handoff install                    # 跨平台一键部署环境（默认不创建桌面图标，可加 --with-desktop-shortcut）
agy-handoff uninstall                  # 干净卸载服务、插件与快捷方式（保留配置与归档）
agy-handoff --version                  # 查看当前版本号
```

---

## 架构概览

<details>
<summary>点击展开仓库目录结构与开发文档索引</summary>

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
│   ├── core/                    # 零依赖核心引擎（配置、LS 客户端、上下文追踪、交接包构建与脱敏、状态机、IShellLinkW 工具）
│   ├── daemon/                  # 纯 Node RFC 6455 CDP 客户端 & 本地鉴权 HTTP 桥接守护进程
│   └── ui/                      # Shadow DOM 聊天框胶囊/悬浮面板/原生设置页签 & 独立中文网页控制台
├── docs/
│   ├── ARCHITECTURE.md          # 完整架构与接口契约文档
│   └── VERIFICATION.md          # 单测与端到端验证报告
├── tests/                       # 单元测试、UI/Daemon 测试、安装器隔离测试、Windows 测试与 E2E 验证脚本
├── DISCLAIMER.md                # 中英双语免责协议与合规声明
├── CHANGELOG.md                 # 版本更新日志
├── 点我一键启动或设置.bat        # Windows 零基础一键双击启动/安装脚本（纯 ASCII + CRLF）
└── 点我一键启动或设置.sh         # Linux 零基础一键启动/安装脚本
```

</details>

更多细节请参阅：
- [架构设计与接口契约 (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)
- [测试与实机验证报告 (`docs/VERIFICATION.md`)](./docs/VERIFICATION.md)
- [版本更新日志 (`CHANGELOG.md`)](./CHANGELOG.md)

---

## 常见问题

1. **Windows 电脑没有安装 Node.js 也能用吗？**  
   可以！只要安装了 Antigravity 桌面客户端，`点我一键启动或设置.bat` 会自动通过 `ELECTRON_RUN_AS_NODE=1` 复用 Antigravity 内置运行时，无需手动装 Node.js；且所有 Windows `.lnk` 快捷方式均通过 `IShellLinkW` UTF-16 接口处理，完全兼容中文用户名与中文目录。
2. **Windows 首次安装后聊天框还没出现胶囊怎么办？**  
   Windows 独立版 `Antigravity.exe` 不会读取 `argv.json`，必须通过带 `--remote-debugging-port=0` 的快捷方式启动。若安装前 Antigravity 已经打开，请彻底退出 Antigravity（包括右下角系统托盘图标）并从桌面、任务栏或开始菜单快捷方式重新打开一次（也可运行 `agy-handoff doctor` 查看实时进程诊断），胶囊就会立即挂载。
3. **开启监控会降低 Prefix Cache 命中率吗？**  
   不会。插件仅使用轻量级 `Stop` Hook（永远返回 `{}`），日常采样全部通过旁路读取 `transcript.jsonl` 增量尾部与 `LanguageServerService` 接口完成，绝不向当前上下文注入任何隐藏文本。
4. **自动开新窗后，会保持我当前选择的模型吗？**  
   会的。系统通过 `GetCascadeModelConfigData` 动态映射模型目录，优先读取主规划模型（`USER_INPUT` / `<USER_SETTINGS_CHANGE>` / `staticConfig`），不受 Plan & Execute 执行卸载模型或内部压缩影子模型干扰，在 Tier 1（`CreateConversation`）与 Tier 2（`agentapi`）创建新会话时精准锁定原模型及思考档位，并在建窗后通过 `GetCascadeTrajectory` 校验确认，避免退回默认最简模型。
5. **安装会覆盖我的代理配置或重启 Antigravity 吗？**  
   不会。Linux 安装脚本检测到 `.desktop` 文件中已有 `--remote-debugging-port` 时会原封不动跳过；即使需要追加参数也会先做 `.bak` 备份并完整保留原有的 `HTTPS_PROXY` 等环境变量。Windows 也会先备份到 `backups/`，且绝不会 `kill` 或重启正在运行的 IDE 进程。
6. **子代理或 `/swarm` 多代理任务会被误触自动开新窗吗？**  
   不会。系统会同时核验 `GetConversation.metadata.parentConversationId` 以及 `transcript.jsonl` 首行是否包含 `USER_INPUT`，任何子代理或后台协作工人都会被精确隔离在 `subagent_blocked` 状态。
7. **同时安装了 `antigravity-codex-theme` 会冲突吗？**  
   不会，两者完全独立运行且可并排共存。检测到 `#ag-live-metrics-pill` 时会自动切换为紧凑胶囊；在「设置」侧边栏中，「自动续接」与「Codex 主题」页签也会并排显示并互斥切换，互不遮挡。
8. **为什么安装后桌面上没有出现「Antigravity 自动续接助手」图标？**  
   为保持桌面清爽，默认仅在开始菜单（Windows）或系统应用菜单（Linux）创建入口，同时可直接在 Antigravity「设置 -> 自动续接」、聊天框胶囊或终端 `agy-handoff open-panel` 中打开设置；重新运行安装器还会自动清理旧版桌面图标。如确需桌面图标，安装时传入 `--with-desktop-shortcut`（Linux/CLI）或 `-WithDesktopShortcut`（Windows）即可。
9. **系统或 Antigravity 客户端升级后会失效吗？**  
   操作系统升级不会影响本工具；Antigravity 客户端日常更新由于我们**从不修改官方 `app.asar`**，插件与设置页签均可直接继续生效。在 Windows 上若 Antigravity 安装器升级时重置了直接指向 `.exe` 的 `.lnk` 启动参数，后台守护进程也会每 5 分钟通过 `IShellLinkW` 自动检测并自愈补全 `--remote-debugging-port=0`。

---

## 致谢

本项目的诞生离不开 **Google Gemini** 的深度协同工程支持，以及开源社区众多先行者在 Antigravity 生态与自动交接领域的无私探索。谨向以下平台、项目与原作者致以诚挚感谢：

### AI 协同与原生生态

- **[Google Gemini](https://gemini.google.com/) & Google Antigravity**：特别感谢 **Google Gemini** 在本项目架构设计、零依赖工程实现、跨平台排障（Windows / Linux / macOS）、测试覆盖与中英双语文档打磨中的全程 AI 协同支持，以及 **Google Antigravity** 提供的原生运行时、`LanguageServerService`、`ConversationService` 与 Hook / Plugin 扩展生态。

### UI 视觉、CDP 与 Antigravity 生态插件

| 开源项目 | 协议 | 核心灵感与致谢点 |
| :--- | :---: | :--- |
| [nkjDSLcvanv/antigravity-codex-theme](https://github.com/nkjDSLcvanv/antigravity-codex-theme) | `MIT` | 聊天框底栏胶囊并排共存设计、原生设置侧边栏页签布局思路、README 视觉呈现参考，以及 CDP / Trusted Types 实践经验 |
| [Anarcadia/chuanban-antigravity-theme-patch](https://github.com/Anarcadia/chuanban-antigravity-theme-patch) | `MIT` | `antigravity-codex-theme` 的早期灵感来源，在 Antigravity CDP 运行时注入与启动接力探索方面提供了宝贵先例 |
| [AGI-is-going-to-arrive/Antigravity-Context-Window-Monitor](https://github.com/AGI-is-going-to-arrive/Antigravity-Context-Window-Monitor) | `MIT` | 零第三方依赖纯 Node RFC 6455 CDP WebSocket 实现、Shadow DOM 零 `innerHTML` 挂载范式，以及 `CHECKPOINT` 压缩后水位复位思路 |
| [elviscjn-cjn/antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer) | `MIT` | `LanguageServerService` 实时用量遥测路径，以及压缩后增量恢复（定额切片与密钥脱敏）工程思路 |
| [n2ns/antigravity-panel](https://github.com/n2ns/antigravity-panel) | `Apache-2.0` | 基于 `stepCount` 变化节流的 RPC 校准策略与 `max(estimatedTokensUsed, inputTokens + cacheReadTokens)` 精确上下文计算公式 |
| [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) | `MIT` | Antigravity Hub 本地发现机制（`daemon/hub_*.json`）与 Linux `.desktop` 保留 `env` 代理参数的防踩坑经验 |
| [FableFatale/antigravity-context-monitor](https://github.com/FableFatale/antigravity-context-monitor) | `MIT` | Antigravity 上下文监控 Hook 早期探索与跨平台兼容性警示 |

### 自动交接与跨窗接力蓝本

| 开源项目 | 协议 | 核心灵感与致谢点 |
| :--- | :---: | :--- |
| [cablate/ctx-handoff-mod](https://github.com/cablate/ctx-handoff-mod) | `MIT` | 高保真结构化交接单（Handoff Brief）设计与已排除失败路径（`Dead Ends`）逐条保留机制 |
| [alexknowshtml/claude-auto-handoff](https://github.com/alexknowshtml/claude-auto-handoff) | `MIT` | 单会话防重复触发状态机、`floor + 40,000` 新窗净空门槛护栏与 `facts-only` 纯代码事实兜底策略 |
| [trytofly94/handoff-compact](https://github.com/trytofly94/handoff-compact) | `MIT` | `carriedTail` 跨代递归保留最近 N 轮真实对话原话尾巴机制 |
| [wrg32786/aigent-os](https://github.com/wrg32786/aigent-os) | `MIT` | 基于 `O_CREAT \| O_EXCL` 的跨进程原子独占锁与一次性交接防并发设计 |
| [REMvisual/claude-handoff](https://github.com/REMvisual/claude-handoff) | `MIT` | 结构化会话交接流程与跨会话连续性整理思路 |
| [joecheofficial/claude-marathon](https://github.com/joecheofficial/claude-marathon) | `MIT` | 长程自动接力任务设计（原 `josephtandle/claude-marathon`）及按会话隔离交接文件的避坑经验 |
| [qingsongcui/ContextCore](https://github.com/qingsongcui/ContextCore) | `MIT` | 跨客户端上下文持久化与记忆交接架构参考 |
| [wilbeibi/catchup](https://github.com/wilbeibi/catchup) | `MIT` | `transcript.jsonl` 与 `transcript_full.jsonl` 按 `step_index` 合并去重与噪音裁剪思路 |
| [aytzey/showagent](https://github.com/aytzey/showagent) | `MIT` | 跨代理会话检视与接力方案调研参考 |

### 合规说明与架构避坑致谢

> [!NOTE]
> **严格净室实现（Clean-Room Compliance）**：本项目所有源码均独立重新编写并以 [MIT License](./LICENSE) 开源。以下仓库因采用非商业许可或未附带开源许可证，我们**严格遵守其版权边界，未复制其中任何一行源代码**，仅诚挚感谢其公开文档与实践帮助我们识别了 Antigravity 的关键边界条件与防踩坑要点：
> - [lucianlamp/AntiCrow](https://github.com/lucianlamp/AntiCrow)（`PolyForm-Noncommercial-1.0.0`）：CDP 靶标识别与 Antigravity Desktop 2.x 动态调试端口演进避坑洞察；
> - [wojciehm/antigravity-context-guard](https://github.com/wojciehm/antigravity-context-guard)（无 `LICENSE`）：Hook 返回 `systemMessage.metadata` 触发后端异常及 `transcript.jsonl` 尾部半行残片避坑洞察；
> - [zou172866/Antigravity-agy-cmd](https://github.com/zou172866/Antigravity-agy-cmd)（无 `LICENSE`）：基于 `transcript.jsonl` 头部 `USER_INPUT` 精准隔离主/子代理及 `Stop` Hook 安全退让洞察。

---

## 免责协议

> [!WARNING]
> 本项目为社区与 Google Gemini 协同开发的**非官方开源工具**，与 Google LLC 或 Antigravity 官方团队无任何隶属、授权或背书关系。

- **按“现状（AS IS）”提供**：本软件依据 [MIT License](./LICENSE) 开源，不提供任何明示或暗示的适销性、特定用途适用性或跨版本稳定性担保。
- **使用风险自负**：包括本地 CDP 界面挂载、`.lnk` / `.desktop` / `argv.json` 参数备份与修补、后台守护进程运行、自动创建新会话及由此产生的模型 API / 配额消耗在内的全部操作后果，均由使用者自行评估并承担。
- **纯本地运行与脱敏复核**：全部逻辑严格运行于本机回环（`127.0.0.1`），绝不上传任何数据；内置正则脱敏无法保证覆盖 100% 自定义凭据，处理高机密项目时请在分享或归档前人工复核交接文件。

完整中英双语条款请参阅：[**`DISCLAIMER.md`（完整免责协议与开源合规声明）**](./DISCLAIMER.md) 与 [**`LICENSE`（MIT 开源协议）**](./LICENSE)。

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

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源；使用前请同时参阅 [免责协议与开源合规声明 (`DISCLAIMER.md`)](./DISCLAIMER.md)。
