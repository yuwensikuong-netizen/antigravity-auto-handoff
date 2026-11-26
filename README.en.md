# Antigravity Auto Handoff (`antigravity-auto-handoff`)

[简体中文](./README.md) | [English](./README.en.md)

A **zero-dependency** context monitor and automated conversation handoff engine for Antigravity across **Windows, Linux, and macOS**. It provides **dual in-app controls** — a lightweight Shadow DOM status capsule in the chat input toolbar (`🔄 续接 85%`) and a **native Antigravity Settings Sidebar tab (`设置 -> 自动续接 v1.0.0`)** right alongside `Codex 主题` — preserves **100% Prefix Cache hit rate** in daily usage, and seamlessly hands off context to a new conversation under the same project and model when context usage approaches its limit.

---

## Quick Start — Windows Zero-Config One-Click (Recommended)

No command-line experience or standalone Node.js installation required, and **zero Desktop icon clutter by default**:

1. **Download or clone** this repository (grab `antigravity-auto-handoff-v1.0.0.zip` from [GitHub Releases](https://github.com/yuwensikuong-netizen/antigravity-auto-handoff/releases/latest) or `git clone`).
2. **Double-click `点我一键启动或设置.bat`** in the repository root:
   - **Zero Node.js install needed**: automatically detects Node.js `>= 22.13.0` (system, nvm, fnm, volta, scoop, AntigravityTools) or falls back to Antigravity's built-in Electron runtime (`ELECTRON_RUN_AS_NODE=1`).
   - **Zero black CMD window & zero Desktop clutter**: writes hidden UTF-16LE `.vbs` launchers (`wscript.exe`, window mode `0` with zero handle inheritance), configures logon autostart (automatically falling back to `HKCU\...\Run` on standard non-admin accounts), starts the background daemon immediately, and creates a **Start Menu** shortcut (**`Antigravity 自动续接助手`**) without cluttering your Desktop by default (re-running the installer automatically cleans up any legacy Desktop shortcut; pass `-WithDesktopShortcut` if you explicitly want a Desktop icon).
   - **Safe CDP setup**: patches `~/.antigravity/argv.json` with `"remote-debugging-port": 9222` (preserving JSONC comments) and appends `--remote-debugging-port=0` only to Desktop, Start Menu, and **TaskBar (`User Pinned\TaskBar`)** `.lnk` shortcuts targeting `Antigravity.exe` or `Antigravity - Insiders.exe` directly (never mutating `wscript.exe` or custom script wrappers, while reporting skipped wrappers because standalone Windows `Antigravity.exe` ignores `argv.json`), after creating backups in `backups/`.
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

## Quick Start — Linux & macOS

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

> **Safety Guarantees**:
> - Existing `--remote-debugging-port` entries in `~/.local/share/applications/antigravity-app.desktop` (or `antigravity.desktop`) are left untouched. When appending is needed, a `.bak` backup is created and all existing `env HTTPS_PROXY=...` settings are preserved.
> - On Windows, existing `argv.json` and `.lnk` shortcuts are backed up under `backups/` before patching, existing `--remote-debugging-port` entries are skipped untouched, and only `.lnk` targets pointing directly to `Antigravity.exe` / `Antigravity - Insiders.exe` are patched (custom `wscript.exe` / script launchers are never modified).
> - Running Antigravity IDE, `language_server`, and `antigravity-codex-theme` processes are never terminated or restarted.

### App & OS Update Resilience

- **OS updates don't break anything**: Windows, Linux, and macOS updates leave your configuration and handoff archives intact under `~/.gemini/antigravity/auto-handoff/`.
- **Routine Antigravity updates keep everything working**: official `app.asar` bundles are **never modified**. The chatbar capsule and native Settings Sidebar tab inject cleanly over CDP and hot-reload automatically across `WIDGET_VERSION` updates.
- **Automatic Windows `.lnk` flag self-healing**: if an Antigravity Windows installer update resets direct `.lnk` arguments (stripping `--remote-debugging-port=0`), the background daemon automatically detects and restores `--remote-debugging-port=0` on direct `Antigravity.exe` / `Antigravity - Insiders.exe` shortcuts every 5 minutes (with automatic `.bak` snapshots in `backups/` and zero mutation of custom `wscript.exe` wrappers).

### macOS Usage

macOS can run `node bin/agy-handoff.mjs` commands directly (`open-panel`, `doctor`, `status`, `trigger`, `daemon`), with native support for `~/Library/Application Support/Antigravity/DevToolsActivePort`, `~/.antigravity/argv.json`, `pbcopy`, and `osascript` notifications.

---

## Key Features

- **Dual In-App Controls (Chatbar Capsule + Native Settings Sidebar Tab, Trusted Types Safe)**:
  - Connects over local `DevToolsActivePort` or `argv.json` CDP ports (Stable & Insiders, supporting both `https://127.0.0.1` and `vscode-file://` Workbench targets) using a pure Node.js RFC 6455 WebSocket client (zero external npm packages).
  - Uses `document.createElement` + `textContent` exclusively (**zero `innerHTML` / `insertAdjacentHTML`**).
  - **Chatbar Bottom Capsule**: automatically adapts to your workspace and Antigravity 2.0 split panes (`[data-testid="conversation-view"][data-cascade-id]`): displays a compact capsule (`🔄 续接 85%`) alongside `#ag-live-metrics-pill` when `antigravity-codex-theme` is present, or a `ResizeObserver`-responsive standalone capsule (`🟢 Ctx XX% · 缓存 XX% · 续接 85%`, auto-compacting on narrow toolbars) otherwise, with a quick popover (`#ag-auto-handoff-popover`) and countdown banner (`#ag-auto-handoff-banner`).
  - **Native Antigravity Settings Sidebar Tab (`设置 -> 自动续接 v1.0.0`)**: mounts right alongside `Codex 主题` (`#ag-settings-nav-btn`) inside Antigravity's native Settings sidebar with mutual-exclusion tab switching and Shadow DOM isolation (`#ag-auto-handoff-settings-pane`), giving you full threshold sliders, mode/behavior switches, live session status, the 7-item environment health check, recent handoffs, and a direct button to open the standalone web console without leaving Antigravity.
- **Zero-Injection Prefix Cache Protection**:
  - Registers **only** a lightweight `Stop` hook (`plugin/hooks.json`, returning `{}` via `stop-hook.sh` on Unix or `stop-hook.cmd` + `stop-hook.mjs` on Windows), never a `PreInvocation` hook.
  - Daily monitoring reads `transcript.jsonl` incremental tails and `LanguageServerService` metadata out-of-band with **0 bytes** injected into your prompt stream.
- **4-Guard Anti-Loop State Machine**:
  1. `O_CREAT | O_EXCL` per-conversation atomic file lock + `ledger.json` consumption ledger (with 120s stale lock recovery).
  2. Dual main/subagent isolation (`metadata.parentConversationId` + `USER_INPUT` header check) so subagents and `/swarm` workers never trigger handoffs.
  3. Turn-completion wait (`RUN_STATE_RUNNING` pauses handoff until idle) and typing pause detection.
  4. `floorTokens + 40,000` headroom guard for handoff children + `maxChainDepth` circuit breaker.
- **3-Tier Handoff Dispatch**:
  - **Tier 1**: Native `ConversationService/CreateConversation` (with automatic retry omitting `model` if a custom model identifier fails).
  - **Tier 2**: Local `agentapi` CLI fallback (on Windows, unwraps `.bat`/`.cmd` wrappers to invoke the target `.exe` directly for full multi-line/Unicode/metacharacter safety, with a guarded `cmd.exe /d /s /c call` fallback and `ELECTRON_RUN_AS_NODE` stripping).
  - **Tier 3**: System clipboard (Windows UTF-8 PowerShell `Set-Clipboard` / `clip.exe`, macOS `pbcopy`, Linux `xclip` / `wl-copy` / `xsel`) + desktop notification.
- **Standalone Web Console & Live Doctor Check**:
  - Authenticated local web dashboard (`open-panel`) with live threshold sliders, simulation mode, lineage history, and a 7-row environment health check (`node`, `languageServer`, `agentapi`, `cdp` with live Windows `Antigravity.exe` PID flag diagnosis, live widget injection status `聊天栏胶囊注入状态`, `desktopEntry` including TaskBar & wrapper shadowing checks, and `daemon`).

---

## Configuration

Stored atomically in `~/.gemini/antigravity/auto-handoff/config.json` (`%USERPROFILE%\.gemini\antigravity\auto-handoff\config.json` on Windows, overridable via `AGY_HANDOFF_HOME`):

| Option | Type | Default | Range / Values | Description |
| --- | --- | --- | --- | --- |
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
agy-handoff doctor                     # Run 6-item environment diagnostic (--json supported)
agy-handoff status                     # Show daemon, config, and session status (--cid <ID>)
agy-handoff trigger --simulate         # Preview the 8s countdown banner without creating a session
agy-handoff trigger --cid <ID>         # Trigger handoff immediately (--copy-only / --cancel / --snooze)
agy-handoff install                    # Cross-platform setup (no Desktop icon by default; pass --with-desktop-shortcut to opt in)
agy-handoff uninstall                  # Cleanly uninstall service, plugin, and shortcuts
agy-handoff --version                  # Print installed version
```

---

## Architecture & Verification

- [Architecture & Interface Specification](./docs/ARCHITECTURE.md)
- [Test & Live Verification Report](./docs/VERIFICATION.md)

Run local checks and tests:

```bash
npm run check
bash -n scripts/*.sh plugin/*.sh 点我一键启动或设置.sh   # Unix
npm test
```

---

## FAQ

- **Can I use this on Windows without installing Node.js?**
  Yes. `点我一键启动或设置.bat` and `scripts/install-windows.ps1` automatically fall back to Antigravity's built-in Electron runtime (`ELECTRON_RUN_AS_NODE=1`) if standalone Node.js `>= 22.13` is not installed.
- **Why don't I see the capsule immediately after first Windows install?**
  Standalone Windows `Antigravity.exe` ignores `~/.antigravity/argv.json` and requires `--remote-debugging-port=0` on the launched shortcut. If Antigravity was already running before installation, fully exit Antigravity (including the system tray icon) and reopen it from the Desktop/TaskBar/Start Menu shortcut (`agy-handoff doctor` will confirm live process flags).
- **Does this hurt my Prefix Cache hit rate?**
  No. It registers only a `Stop` hook (returning `{}`) and monitors conversations out-of-band via `transcript.jsonl` and `LanguageServerService`.
- **Will installing break my proxy settings or restart Antigravity?**
  No. Existing `--remote-debugging-port` entries are skipped untouched, backups are always created before edits, and running IDE processes are never killed or restarted.
- **Can subagents or `/swarm` workers trigger handoffs?**
  No. Both `parentConversationId` and the `transcript.jsonl` `USER_INPUT` header are checked so only primary user conversations can trigger handoffs.
- **Why isn't there a shortcut icon on my Desktop after installing?**
  By default, the installer keeps your Desktop clean and creates only the Start Menu (Windows) or Application Menu (Linux) shortcut, while automatically removing any legacy Desktop shortcut on re-install. You can control everything inside Antigravity (`设置 -> 自动续接` or the chatbar capsule) or via `agy-handoff open-panel`, and pass `--with-desktop-shortcut` (Linux/CLI) or `-WithDesktopShortcut` (Windows) if you explicitly want a Desktop icon.
- **Will OS or Antigravity updates break it?**
  No. Official `app.asar` files are never touched, so routine Antigravity updates keep everything working cleanly, and on Windows the background daemon auto-heals direct `.lnk` `--remote-debugging-port=0` flags every 5 minutes if an Antigravity installer update resets them.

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

[MIT](./LICENSE)
