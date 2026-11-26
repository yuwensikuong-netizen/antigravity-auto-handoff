<div align="center">

<h1>Antigravity Auto Handoff</h1>

<p><strong>Zero-dependency context monitor, dual in-app controls &amp; Prefix-Cache-safe automated handoff engine for Google Antigravity</strong></p>

<p>
  <a href="#windows-quick-start">Windows One-Click</a> ·
  <a href="#linux-and-macos-quick-start">Linux / macOS</a> ·
  <a href="#key-features">Key Features</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#cli-commands">CLI</a> ·
  <a href="#acknowledgments">Acknowledgments</a> ·
  <a href="#disclaimer">Disclaimer</a> ·
  <a href="./README.md">简体中文</a>
</p>

<p>
  Never modifies official <code>app.asar</code> bundles; preserves <strong>100% Prefix Cache hit rate</strong> via out-of-band sampling and a zero-injection <code>Stop</code> hook.<br>
  Provides <strong>dual in-app controls</strong> — a chatbar bottom capsule &amp; a native Settings Sidebar tab — and seamlessly hands off context to a new conversation under the same project and exact model.
</p>

<p>
  <a href="https://github.com/yuwensikuong-netizen/antigravity-auto-handoff/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/yuwensikuong-netizen/antigravity-auto-handoff/ci.yml?branch=main&label=CI&labelColor=363636&logo=githubactions&logoColor=white" alt="CI"></a>
  <a href="https://github.com/yuwensikuong-netizen/antigravity-auto-handoff/releases/latest"><img src="https://img.shields.io/static/v1?label=release&message=v1.0.0&color=2B7FFF&labelColor=363636" alt="Release v1.0.0"></a>
  <img src="https://img.shields.io/static/v1?label=Node.js&message=%3E%3D%2022.13.0&color=339933&labelColor=363636&logo=nodedotjs&logoColor=white" alt="Node.js >= 22.13.0">
  <img src="https://img.shields.io/static/v1?label=platform&message=Windows%20%C2%B7%20Linux%20%C2%B7%20macOS&color=4B5563&labelColor=363636" alt="Windows · Linux · macOS">
  <a href="./LICENSE"><img src="https://img.shields.io/static/v1?label=license&message=MIT&color=10B981&labelColor=363636" alt="MIT License"></a>
</p>

<p>
  <a href="#windows-quick-start"><img src="https://img.shields.io/static/v1?label=WINDOWS&message=ONE-CLICK%20BAT&color=2B7FFF&style=for-the-badge&labelColor=181818&logo=windows&logoColor=white" alt="Windows One-Click"></a>
  <a href="#linux-and-macos-quick-start"><img src="https://img.shields.io/static/v1?label=LINUX%20%2F%20MACOS&message=QUICK%20START&color=0D9488&style=for-the-badge&labelColor=181818&logo=gnubash&logoColor=white" alt="Linux and macOS Quick Start"></a>
  <a href="#acknowledgments"><img src="https://img.shields.io/static/v1?label=CREDITS&message=GEMINI%20%2B%2019%20REPOS&color=6366F1&style=for-the-badge&labelColor=181818&logo=googlegemini&logoColor=white" alt="Acknowledgments"></a>
  <a href="#disclaimer"><img src="https://img.shields.io/static/v1?label=NOTICE&message=DISCLAIMER&color=475569&style=for-the-badge&labelColor=181818" alt="Disclaimer"></a>
</p>

</div>

---

| Capability | Highlights | Safety & Craft |
| :--- | :--- | :--- |
| **Dual In-App Controls** | Adaptive chatbar bottom capsule (`🔄 续接 85%`) + native Settings Sidebar tab (**`设置 -> 自动续接 v1.0.0`**) with mini KPI stat cards & animated pill switches | Zero `innerHTML`, 100% Trusted Types & Shadow DOM isolated; coexists cleanly with `antigravity-codex-theme` |
| **Zero-Loss Prefix Cache** | Out-of-band `transcript.jsonl` tail tracking + `stepCount`-throttled `LanguageServerService` calibration; registers only a `{}`-returning `Stop` hook | Never registers a prompt-injecting `PreInvocation` hook — 0 bytes injected into daily turns |
| **Exact Model Lock & Numbered Relays** | Dynamic LS model-catalog mapping immune to Plan & Execute offload & shadow models; monotonic sequential titles (`[续接 #1]`, `[续接 #2]`…, never stacking `[续接] [续接]`) with `carriedTail(3)` & `Dead Ends` | Built-in secret redaction; `CreateConversation` → `agentapi` → clipboard + desktop notification fallback with post-create model verification |
| **4-Guard Anti-Loop Machine** | `O_CREAT \| O_EXCL` per-conversation atomic lock, dual main/subagent isolation, turn-completion & typing pause, `floor + 40,000` headroom + circuit breaker | Subagents & `/swarm` workers never trigger handoffs; zero runaway handoff loops |
| **Cross-Platform & Update Resilience** | Zero-config Windows `.bat` (built-in runtime fallback, Unicode-safe `IShellLinkW` `.lnk` handling) + portable Linux & macOS tooling | Official `app.asar` never modified; Windows daemon auto-heals direct `.lnk` CDP flags every 5 minutes |

---

## Windows Quick Start

No command-line experience or standalone Node.js installation required, **zero Desktop icon clutter by default**, and **full Unicode/CJK path safety across all Windows locales**:

1. **Download or clone** this repository (grab `antigravity-auto-handoff-v1.0.0.zip` from [GitHub Releases](https://github.com/yuwensikuong-netizen/antigravity-auto-handoff/releases/latest) or `git clone`).
2. **Double-click `点我一键启动或设置.bat`** in the repository root:
   - **Zero Node.js install needed**: automatically detects Node.js `>= 22.13.0` (system, nvm, fnm, volta, scoop, AntigravityTools) or falls back to Antigravity's built-in Electron runtime (`ELECTRON_RUN_AS_NODE=1`).
   - **Zero black CMD window & zero Desktop clutter**: writes hidden UTF-16LE `.vbs` launchers (`wscript.exe`, window mode `0` with zero handle inheritance), configures logon autostart (automatically falling back to `HKCU\...\Run` on standard non-admin accounts), starts the background daemon immediately, and creates a **Start Menu** shortcut (**`Antigravity 自动续接助手`**) without cluttering your Desktop by default (re-running the installer automatically cleans up any legacy Desktop shortcut; pass `-WithDesktopShortcut` if you explicitly want a Desktop icon).
   - **Unicode-safe CDP setup (`IShellLinkW`)**: patches `~/.antigravity/argv.json` with `"remote-debugging-port": 9222` (preserving JSONC comments) and uses .NET COM `CLSID_ShellLink` + `IShellLinkW` + `IPersistFile` (UTF-16 `UnmanagedType.LPWStr`, deterministic `Marshal.FinalReleaseComObject` cleanup — avoiding `WScript.Shell` CP_ACP ANSI corruption of CJK/non-ASCII usernames & paths on English-locale Windows) to append `--remote-debugging-port=0` strictly to Desktop, Start Menu, and **TaskBar (`User Pinned\TaskBar`)** `.lnk` shortcuts targeting `Antigravity.exe` or `Antigravity - Insiders.exe` directly (never mutating `wscript.exe` or custom script wrappers), after creating backups in `backups/`.
3. **First-time install note**: if Antigravity was already open before your first install, fully exit Antigravity (**including the system tray icon**) and reopen it once from the patched Start Menu/TaskBar/Desktop shortcut so the chatbar capsule **`🔄 续接 85%`** (or responsive **`🟢 Ctx XX% · 缓存 XX% · 续接 85%`** in standalone mode) and the native **`设置 -> 自动续接`** tab activate immediately.

### Windows PowerShell CLI (Optional)

```powershell
# Install and open the web console (no Desktop shortcut by default)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -OpenPanel

# Opt in to creating a Desktop shortcut as well
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -WithDesktopShortcut

# Standard uninstall (stops daemon, removes autostart, plugin, and shortcuts; preserves config & archives)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-windows.ps1

# Full uninstall including configuration and handoff archives
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-windows.ps1 -PurgeData -Yes
```

---

## Linux and macOS Quick Start

### Requirements

- **Node.js `>= 22.13.0`** (on Windows, Antigravity's built-in runtime works as a zero-install fallback)
- Antigravity launched with `--remote-debugging-port` (configured safely by the installer if missing)

### Install on Linux

```bash
git clone https://github.com/yuwensikuong-netizen/antigravity-auto-handoff.git
cd antigravity-auto-handoff
bash scripts/install-linux.sh

# Optional: also place a shortcut on the Desktop (by default only the Application Menu entry is created and legacy Desktop shortcuts are removed)
bash scripts/install-linux.sh --with-desktop-shortcut
```

Or use the one-click launcher from the repository root (installs if needed, then opens the web console):

```bash
./点我一键启动或设置.sh
```

By default, **no icon is added to your Desktop** (and re-running the installer automatically removes any legacy Desktop shortcut). You can manage settings anytime via Antigravity's **chatbar capsule**, **native `设置 -> 自动续接` Settings tab**, your **Application Menu / Start Menu**, or `agy-handoff open-panel` (pass `--with-desktop-shortcut` if you want a Desktop icon).

> [!TIP]
> **Safety Guarantees**:
> - Existing `--remote-debugging-port` entries in `~/.local/share/applications/antigravity-app.desktop` (or `antigravity.desktop`) are left untouched. When appending is needed, a `.bak` backup is created and all existing `env HTTPS_PROXY=...` settings are preserved.
> - On Windows, existing `argv.json` and `.lnk` shortcuts are backed up under `backups/` before patching via Unicode-safe `IShellLinkW`, existing `--remote-debugging-port` entries are skipped untouched, and only `.lnk` targets pointing directly to `Antigravity.exe` / `Antigravity - Insiders.exe` are patched (custom `wscript.exe` / script launchers are never modified).
> - Running Antigravity IDE, `language_server`, and `antigravity-codex-theme` processes are never terminated or restarted.

### App & OS Update Resilience

- **OS updates don't break anything**: Windows, Linux, and macOS updates leave your configuration and handoff archives intact under `~/.gemini/antigravity/auto-handoff/`.
- **Routine Antigravity updates keep everything working**: official `app.asar` bundles are **never modified**. The chatbar capsule and native Settings Sidebar tab inject cleanly over CDP and hot-reload automatically across `WIDGET_VERSION` updates.
- **Automatic Windows `.lnk` flag self-healing**: if an Antigravity Windows installer update resets direct `.lnk` arguments (stripping `--remote-debugging-port=0`), the background daemon automatically detects and restores `--remote-debugging-port=0` on direct `Antigravity.exe` / `Antigravity - Insiders.exe` shortcuts every 5 minutes using Unicode-safe `IShellLinkW` (with automatic `.bak` snapshots in `backups/` and zero mutation of custom `wscript.exe` wrappers).

### macOS Usage

macOS can run `node bin/agy-handoff.mjs` commands directly (`open-panel`, `doctor`, `status`, `trigger`, `daemon`), with native support for `~/Library/Application Support/Antigravity/DevToolsActivePort`, `~/.antigravity/argv.json`, `pbcopy`, and `osascript` notifications.

---

## Key Features

- **Dual In-App Controls (Chatbar Capsule + Native Settings Sidebar Tab, Trusted Types Safe)**:
  - Connects over local `DevToolsActivePort` or `argv.json` CDP ports (Stable & Insiders, supporting both `https://127.0.0.1` and `vscode-file://` Workbench targets) using a pure Node.js RFC 6455 WebSocket client (zero external npm packages).
  - Uses `document.createElement` / `createElementNS` + `textContent` exclusively (**zero `innerHTML` / `insertAdjacentHTML`**).
  - **Chatbar Bottom Capsule**: automatically adapts to your workspace and Antigravity 2.0 split panes (`[data-testid="conversation-view"][data-cascade-id]`): displays a compact capsule (`🔄 续接 85%`) alongside `#ag-live-metrics-pill` when `antigravity-codex-theme` is present, or a `ResizeObserver`-responsive standalone capsule (`🟢 Ctx XX% · 缓存 XX% · 续接 85%`, auto-compacting on narrow toolbars) otherwise, with a polished popover (`#ag-auto-handoff-popover`) featuring an animated toggle switch and a countdown banner (`#ag-auto-handoff-banner`).
  - **Native Antigravity Settings Sidebar Tab (`设置 -> 自动续接 v1.0.0`)**: mounts right alongside `Codex 主题` (`#ag-settings-nav-btn`) inside Antigravity's native Settings sidebar with mutual-exclusion tab switching and Shadow DOM isolation (`#ag-auto-handoff-settings-pane`), adapting seamlessly to both light and dark themes. Includes 3-column mini KPI stat cards (Context %, Prefix Cache Hit %, Relay Number & Detected Model), smooth gradient progress bar, animated pill toggle switches, full threshold sliders, the 7-item environment health check, recent handoffs with sequential `续接 #N` badges, an in-app About / Acknowledgments / Disclaimer card, and one-click access to the standalone web console.
- **Zero-Injection Prefix Cache Protection**:
  - Registers **only** a lightweight `Stop` hook (`plugin/hooks.json`, returning `{}` via `stop-hook.sh` on Unix or `stop-hook.cmd` + `stop-hook.mjs` on Windows), never a `PreInvocation` hook.
  - Daily monitoring reads `transcript.jsonl` incremental tails and `LanguageServerService` metadata out-of-band with **0 bytes** injected into your prompt stream.
- **4-Guard Anti-Loop State Machine**:
  1. `O_CREAT | O_EXCL` per-conversation atomic file lock + `ledger.json` consumption ledger (with 120s stale lock recovery).
  2. Dual main/subagent isolation (`metadata.parentConversationId` + `USER_INPUT` header check) so subagents and `/swarm` workers never trigger handoffs.
  3. Turn-completion wait (`RUN_STATE_RUNNING` pauses handoff until idle) and typing pause detection.
  4. `floorTokens + 40,000` headroom guard for handoff children + `maxChainDepth` circuit breaker, paired with a separate monotonic sequential **`handoffNumber`** (`[续接 #1]`, `[续接 #2]`, `[续接 #3]`…): unlike `chainDepth` (which tracks consecutive unattended handoffs and resets upon user interaction), `handoffNumber` monotonically increments across the entire lineage, strips any prior `[续接]` / `[续接 #N]` prefixes to prevent stacked `[续接] [续接]` titles, stamps `# [auto-handoff #N]` into each handoff brief, and renders numbered badges in UI history chips.
- **Exact Model Preservation & 3-Tier Handoff Dispatch**:
  - **Dynamic Model Resolution & Anti-Downgrade Lock**: Combines `GetCascadeModelConfigData`, `GetCascadeTrajectory`, `USER_INPUT.userConfig.plannerConfig.planModel`, and full-transcript `<USER_SETTINGS_CHANGE>` (`Model Selection`) to lock the user's exact active model and effort tier (e.g., `High` / `XHigh`) across mid-chat switches and chained handoffs—completely immune to Plan & Execute offload models and internal shadow/checkpoint summarizer models.
  - **Tier 1**: Native `ConversationService/CreateConversation` trying canonical `[modelId, modelEnum]` candidates in order before ever falling back, then verifying the pinned model via `GetCascadeTrajectory` (`requestedModel`, `effectiveModel`, `modelVerified`, `modelFallbackUsed`, `modelWarning`).
  - **Tier 2**: Local `agentapi` CLI fallback using the same canonical model candidates (on Windows, unwraps `.bat`/`.cmd` wrappers to invoke the target `.exe` directly for full multi-line/Unicode/metacharacter safety, with a guarded `cmd.exe /d /s /c call` fallback and `ELECTRON_RUN_AS_NODE` stripping).
  - **Tier 3**: System clipboard (Windows UTF-8 PowerShell `Set-Clipboard` / `clip.exe`, macOS `pbcopy`, Linux `xclip` / `wl-copy` / `xsel`) + desktop notification.
- **Modern Standalone Web Console & Live Doctor Check**:
  - Zero-external-resource authenticated local web dashboard (`open-panel`) with light/dark theme toggle, a full-width 4-KPI live telemetry command deck (context % with threshold-tick gradient bar, cache hit %, detected model, 3s live polling, and quick actions), animated pill toggle switches, threshold sliders, lineage history, a 7-row environment health check (`node`, `languageServer`, `agentapi`, `cdp` with live Windows `Antigravity.exe` PID flag diagnosis, live widget injection status, `desktopEntry` including TaskBar & wrapper shadowing checks, and `daemon`), and a bottom credits & disclaimer footer.

---

## Configuration

Stored atomically in `~/.gemini/antigravity/auto-handoff/config.json` (`%USERPROFILE%\.gemini\antigravity\auto-handoff\config.json` on Windows, overridable via `AGY_HANDOFF_HOME`):

| Option | Type | Default | Range / Values | Description |
| :--- | :--- | :--- | :--- | :--- |
| `enabled` | `boolean` | `true` | `true` / `false` | Master enable switch |
| `mode` | `string` | `'auto'` | `'auto'` / `'notify'` | Auto-handoff after countdown vs. notify-only |
| `warnPercent` | `number` | `75` | `5 ~ 95` (`<= handoffPercent - 5`) | Warning threshold (%) |
| `handoffPercent` | `number` | `85` | `10 ~ 98` | Handoff trigger threshold (%) |
| `countdownSec` | `number` | `8` | `3 ~ 60` (integer) | Countdown seconds before creating the new conversation |
| `switchBehavior` | `string` | `'navigate'` | `'navigate'` / `'background'` | Navigate to new conversation or create silently in background |
| `maxChainDepth` | `number` | `2` | `1 ~ 10` (integer) | Maximum consecutive unattended handoffs before circuit break |
| `copyToClipboard` | `boolean` | `true` | `true` / `false` | Also copy the handoff brief to clipboard on trigger |
| `desktopNotify` | `boolean` | `true` | `true` / `false` | Send desktop notification |

---

## CLI Commands

```bash
agy-handoff open-panel                 # Ensure daemon is running and open the web console
agy-handoff open-panel --no-open       # Output the authenticated console URL only
agy-handoff doctor                     # Run full environment diagnostic (--json supported)
agy-handoff status                     # Show daemon, detected model, config, and session status (--cid <ID>)
agy-handoff trigger --simulate         # Preview the 8s countdown banner without creating a session
agy-handoff trigger --cid <ID>         # Trigger handoff immediately (--copy-only / --cancel / --snooze)
agy-handoff install                    # Cross-platform setup (no Desktop icon by default; pass --with-desktop-shortcut to opt in)
agy-handoff uninstall                  # Cleanly uninstall service, plugin, and shortcuts
agy-handoff --version                  # Print installed version
```

---

## Architecture & Verification

- [Architecture & Interface Specification (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)
- [Test & Live Verification Report (`docs/VERIFICATION.md`)](./docs/VERIFICATION.md)
- [Release Changelog (`CHANGELOG.md`)](./CHANGELOG.md)

Run local checks and tests:

```bash
npm run check
bash -n scripts/*.sh plugin/*.sh 点我一键启动或设置.sh   # Unix
npm test
```

---

## FAQ

- **Can I use this on Windows without installing Node.js?**  
  Yes. `点我一键启动或设置.bat` and `scripts/install-windows.ps1` automatically fall back to Antigravity's built-in Electron runtime (`ELECTRON_RUN_AS_NODE=1`) if standalone Node.js `>= 22.13` is not installed, and all `.lnk` operations use UTF-16 `IShellLinkW` so Chinese/non-ASCII usernames and paths work cleanly on any Windows locale.
- **Why don't I see the capsule immediately after first Windows install?**  
  Standalone Windows `Antigravity.exe` ignores `~/.antigravity/argv.json` and requires `--remote-debugging-port=0` on the launched shortcut. If Antigravity was already running before installation, fully exit Antigravity (including the system tray icon) and reopen it from the Desktop/TaskBar/Start Menu shortcut (`agy-handoff doctor` will confirm live process flags).
- **Does this hurt my Prefix Cache hit rate?**  
  No. It registers only a `Stop` hook (returning `{}`) and monitors conversations out-of-band via `transcript.jsonl` and `LanguageServerService`.
- **Will the new handoff conversation preserve my selected model?**  
  Yes. The tracker dynamically maps models via `GetCascadeModelConfigData`, prioritizes primary planning selections (`USER_INPUT` / `<USER_SETTINGS_CHANGE>` / `staticConfig`) so Plan & Execute offload models and internal shadow summarizers cannot override your choice, tries canonical `[modelId, modelEnum]` candidates across `CreateConversation` and `agentapi`, and verifies the pinned model via `GetCascadeTrajectory`.
- **Will installing break my proxy settings or restart Antigravity?**  
  No. Existing `--remote-debugging-port` entries are skipped untouched, backups are always created before edits, and running IDE processes are never killed or restarted.
- **Can subagents or `/swarm` workers trigger handoffs?**  
  No. Both `parentConversationId` and the `transcript.jsonl` `USER_INPUT` header are checked so only primary user conversations can trigger handoffs.
- **Why isn't there a shortcut icon on my Desktop after installing?**  
  By default, the installer keeps your Desktop clean and creates only the Start Menu (Windows) or Application Menu (Linux) shortcut, while automatically removing any legacy Desktop shortcut on re-install. You can control everything inside Antigravity (`设置 -> 自动续接` or the chatbar capsule) or via `agy-handoff open-panel`, and pass `--with-desktop-shortcut` (Linux/CLI) or `-WithDesktopShortcut` (Windows) if you explicitly want a Desktop icon.
- **Will OS or Antigravity updates break it?**  
  No. Official `app.asar` files are never touched, so routine Antigravity updates keep everything working cleanly, and on Windows the background daemon auto-heals direct `.lnk` `--remote-debugging-port=0` flags every 5 minutes via `IShellLinkW` if an Antigravity installer update resets them.

---

## Acknowledgments

This project was built through AI-assisted engineering with **Google Gemini** and stands on the shoulders of the open-source Antigravity & automated-handoff community. Heartfelt thanks to every platform, project, and original author below:

### AI Collaboration & Native Ecosystem

- **[Google Gemini](https://gemini.google.com/) & Google Antigravity**: Special thanks to **Google Gemini** for collaborative architecture design, zero-dependency engineering, cross-platform debugging (Windows / Linux / macOS), test suite authoring, and bilingual documentation polish, as well as **Google Antigravity** for its native runtime, `LanguageServerService`, `ConversationService`, and Hook/Plugin ecosystem.

### UI, CDP & Antigravity Ecosystem Plugins

| Project | License | Key Contributions & Inspiration |
| :--- | :---: | :--- |
| [nkjDSLcvanv/antigravity-codex-theme](https://github.com/nkjDSLcvanv/antigravity-codex-theme) | `MIT` | Chatbar capsule coexistence, native Settings Sidebar tab layout design, README presentation inspiration, and CDP / Trusted Types lessons |
| [Anarcadia/chuanban-antigravity-theme-patch](https://github.com/Anarcadia/chuanban-antigravity-theme-patch) | `MIT` | Original inspiration behind `antigravity-codex-theme`, pioneering Antigravity CDP runtime injection and launch relay techniques |
| [AGI-is-going-to-arrive/Antigravity-Context-Window-Monitor](https://github.com/AGI-is-going-to-arrive/Antigravity-Context-Window-Monitor) | `MIT` | Zero-dependency RFC 6455 CDP WebSocket pattern, Shadow DOM zero-`innerHTML` mounting, and `CHECKPOINT` reset handling |
| [elviscjn-cjn/antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer) | `MIT` | `LanguageServerService` usage telemetry and post-compact rehydration ideas (budgeted slicing & secret redaction) |
| [n2ns/antigravity-panel](https://github.com/n2ns/antigravity-panel) | `Apache-2.0` | `stepCount`-throttled RPC calibration and `max(estimatedTokensUsed, inputTokens + cacheReadTokens)` token accounting |
| [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools) | `MIT` | Hub discovery (`daemon/hub_*.json`) and Linux `.desktop` `env` proxy-preservation lessons |
| [FableFatale/antigravity-context-monitor](https://github.com/FableFatale/antigravity-context-monitor) | `MIT` | Early Antigravity context-monitor hook exploration and cross-platform lessons |

### Automated Handoff & Cross-Window Relay Blueprints

| Project | License | Key Contributions & Inspiration |
| :--- | :---: | :--- |
| [cablate/ctx-handoff-mod](https://github.com/cablate/ctx-handoff-mod) | `MIT` | High-fidelity handoff brief design and verbatim `Dead Ends` preservation |
| [alexknowshtml/claude-auto-handoff](https://github.com/alexknowshtml/claude-auto-handoff) | `MIT` | Single-session anti-loop state machine, `floor + 40,000` headroom guard, and `facts-only` fallback |
| [trytofly94/handoff-compact](https://github.com/trytofly94/handoff-compact) | `MIT` | Recursive `carriedTail` recent-turn verbatim preservation across handoff generations |
| [wrg32786/aigent-os](https://github.com/wrg32786/aigent-os) | `MIT` | `O_CREAT \| O_EXCL` exclusive execution lock and one-time handoff token pattern |
| [REMvisual/claude-handoff](https://github.com/REMvisual/claude-handoff) | `MIT` | Structured handoff brief workflow and cross-session continuity patterns |
| [joecheofficial/claude-marathon](https://github.com/joecheofficial/claude-marathon) | `MIT` | Long-running marathon relay design (formerly `josephtandle/claude-marathon`) and per-conversation handoff isolation lessons |
| [qingsongcui/ContextCore](https://github.com/qingsongcui/ContextCore) | `MIT` | Cross-client context persistence and structured relay concepts |
| [wilbeibi/catchup](https://github.com/wilbeibi/catchup) | `MIT` | `transcript.jsonl` + `transcript_full.jsonl` merge by `step_index` and transcript noise filtering |
| [aytzey/showagent](https://github.com/aytzey/showagent) | `MIT` | Cross-agent session inspection and relay design insights |

### License Compliance & Clean-Room Note

> [!NOTE]
> **100% Clean-Room MIT Implementation**: Every line of source code in this repository was independently authored under the [MIT License](./LICENSE). We sincerely thank the authors of the following repositories for high-level architectural and pitfall insights—**zero source code was copied** from any non-commercial or unlicensed project:
> - [lucianlamp/AntiCrow](https://github.com/lucianlamp/AntiCrow) (`PolyForm-Noncommercial-1.0.0`): CDP target discovery & Antigravity Desktop 2.x dynamic port pitfalls;
> - [wojciehm/antigravity-context-guard](https://github.com/wojciehm/antigravity-context-guard) (no `LICENSE`): hook `systemMessage.metadata` backend panic & `transcript.jsonl` partial tail-line pitfalls;
> - [zou172866/Antigravity-agy-cmd](https://github.com/zou172866/Antigravity-agy-cmd) (no `LICENSE`): `transcript.jsonl` `USER_INPUT` header-based subagent filtering & safe Stop-hook yielding insights.

---

## Disclaimer

> [!WARNING]
> This is an **unofficial, community-built open-source tool** created with the assistance of Google Gemini. It has **no affiliation with, endorsement by, or official connection to Google LLC or the Antigravity team**.

- **Provided "AS IS"**: Licensed under the [MIT License](./LICENSE) without warranty of any kind (express or implied), including merchantability, fitness for a particular purpose, or guaranteed compatibility across future client updates.
- **Assumption of Risk**: You assume full responsibility for local CDP UI mounting, `.lnk` / `.desktop` / `argv.json` patching (always backed up first), background daemon execution, automated conversation creation, and any resulting model/API quota usage.
- **Local-Only & Secret Review**: All monitoring and bridges run strictly on `127.0.0.1` with zero external uploads. Built-in regex redaction covers common secrets, but please review archived handoff briefs before sharing sensitive workspace content.

For full bilingual legal terms, see [**`DISCLAIMER.md`**](./DISCLAIMER.md) and [**`LICENSE`**](./LICENSE).

---

## Uninstall

### Windows

```powershell
# Standard uninstall (keeps config & handoff archives)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-windows.ps1

# Remove everything including config and archived handoff briefs
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-windows.ps1 -PurgeData -Yes
```

### Linux

```bash
# Remove service, plugin, CLI wrapper, and shortcuts (keeps config & handoff archives)
agy-handoff uninstall

# Remove everything including config and archived handoff briefs
agy-handoff uninstall --purge-data
```

## License

Released under the [MIT License](./LICENSE). See also [Disclaimer & Third-Party Notice (`DISCLAIMER.md`)](./DISCLAIMER.md).
