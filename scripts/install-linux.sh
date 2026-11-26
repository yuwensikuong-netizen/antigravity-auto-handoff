#!/usr/bin/env bash
# Antigravity 自动续接助手 - Linux 零基础一键安装脚本
# 绝对红线：
#   1. 严禁修改/终止正在运行的 Antigravity / language_server / antigravity-codex-daemon 进程。
#   2. 严禁破坏 antigravity-app.desktop 中的 HTTPS_PROXY 等代理环境变量；已有 --remote-debugging-port 时原封不动跳过。
#   3. 仅部署轻量级 Stop Hook（绝不注册 PreInvocation Hook）。

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

NO_SYSTEMD=0
NO_REPO_DESKTOP=0
OPEN_PANEL=0
WITH_DESKTOP_SHORTCUT=0

while [ $# -gt 0 ]; do
  case "$1" in
    --no-systemd)
      NO_SYSTEMD=1
      shift
      ;;
    --no-repo-desktop)
      NO_REPO_DESKTOP=1
      shift
      ;;
    --open-panel)
      OPEN_PANEL=1
      shift
      ;;
    --with-desktop-shortcut)
      WITH_DESKTOP_SHORTCUT=1
      shift
      ;;
    -h|--help)
      cat <<'EOF'
用法: bash scripts/install-linux.sh [选项]
  --no-systemd             跳过 systemd --user 服务启用与启动（适用于容器/测试环境）
  --no-repo-desktop        不改写项目根目录的 点我一键启动或设置.desktop
  --with-desktop-shortcut  额外在桌面创建快捷方式（默认仅写入应用菜单，并清理旧版桌面图标）
  --open-panel             安装完成后自动打开中文控制面板
EOF
      exit 0
      ;;
    *)
      echo "⚠️ 忽略未知参数: $1"
      shift
      ;;
  esac
done

echo "🚀 开始安装 Antigravity 自动续接助手 (antigravity-auto-handoff)..."

# 1. 探测 Node >= 22.13 绝对路径
check_node_ver() {
  local bin="$1"
  [ -x "$bin" ] || return 1
  local ver
  ver="$("$bin" -p 'process.versions && process.versions.node ? process.versions.node : ""' 2>/dev/null || true)"
  case "$ver" in
    [0-9]*.[0-9]*.[0-9]*)
      local maj="${ver%%.*}"
      local rest="${ver#*.}"
      local min="${rest%%.*}"
      [ "$maj" -gt 22 ] || { [ "$maj" -eq 22 ] && [ "$min" -ge 13 ]; }
      return $?
      ;;
    *)
      return 1
      ;;
  esac
}

NODE_BIN=""
CANDIDATES=()
if [ -n "${AGY_NODE_BIN:-}" ]; then
  CANDIDATES+=("${AGY_NODE_BIN}")
fi
if command -v node >/dev/null 2>&1; then
  CANDIDATES+=("$(command -v node)")
fi
if [ -x "${HOME}/.local/bin/node" ]; then
  CANDIDATES+=("${HOME}/.local/bin/node")
fi
if [ -d "${HOME}/.nvm/versions/node" ]; then
  while IFS= read -r nvm_node; do
    [ -n "$nvm_node" ] && CANDIDATES+=("$nvm_node")
  done < <(ls -1d "${HOME}/.nvm/versions/node"/*/bin/node 2>/dev/null | (sort -V -r 2>/dev/null || sort -r) || true)
fi
if [ -n "${NVM_DIR:-}" ] && [ "${NVM_DIR}" != "${HOME}/.nvm" ] && [ -d "${NVM_DIR}/versions/node" ]; then
  while IFS= read -r nvm_node; do
    [ -n "$nvm_node" ] && CANDIDATES+=("$nvm_node")
  done < <(ls -1d "${NVM_DIR}/versions/node"/*/bin/node 2>/dev/null | (sort -V -r 2>/dev/null || sort -r) || true)
fi
CANDIDATES+=("/usr/local/bin/node" "/usr/bin/node")

for cand in "${CANDIDATES[@]}"; do
  if check_node_ver "$cand"; then
    NODE_BIN="$(readlink -f "$cand" 2>/dev/null || printf '%s' "$cand")"
    break
  fi
done

if [ -z "${NODE_BIN}" ]; then
  echo "❌ 未检测到版本号 >= 22.13 的 Node.js！"
  echo "   请先通过 nvm 安装 Node 22.13+，或通过环境变量指定：AGY_NODE_BIN=/path/to/node bash scripts/install-linux.sh"
  exit 1
fi

NODE_VER="$("${NODE_BIN}" -v)"
echo "✅ 已锁定 Node 绝对路径: ${NODE_BIN} (${NODE_VER})"

# 若 ~/.local/bin/node 缺失，则安全建立软链（绝不覆盖已有可用 node）
mkdir -p "${HOME}/.local/bin"
if [ ! -e "${HOME}/.local/bin/node" ]; then
  ln -sfn "${NODE_BIN}" "${HOME}/.local/bin/node"
  echo "🔗 已在 ~/.local/bin/node 建立软链 -> ${NODE_BIN}"
else
  echo "ℹ️  检测到 ~/.local/bin/node 已存在，保持原样不覆盖。"
fi

# 2. 保护并按需配置 antigravity-app.desktop（若不存在则检查 antigravity.desktop）的 --remote-debugging-port
APPS_DIR="${HOME}/.local/share/applications"
APP_DESKTOP="${APPS_DIR}/antigravity-app.desktop"
if [ ! -f "${APP_DESKTOP}" ] && [ -f "${APPS_DIR}/antigravity.desktop" ]; then
  APP_DESKTOP="${APPS_DIR}/antigravity.desktop"
fi
if [ -f "${APP_DESKTOP}" ]; then
  APP_DESKTOP_NAME="$(basename "${APP_DESKTOP}")"
  if grep -qE '(^|[[:space:]])--remote-debugging-port(=|[[:space:]]|$)' "${APP_DESKTOP}"; then
    echo "🛡️  检测到 ${APP_DESKTOP_NAME} 已包含 --remote-debugging-port，原封不动保留现有代理与启动参数。"
  else
    cp -a "${APP_DESKTOP}" "${APP_DESKTOP}.bak"
    echo "💾 已备份原文件至 ${APP_DESKTOP}.bak"
    "${NODE_BIN}" -e '
      const fs = require("node:fs");
      const file = process.argv[1];
      const raw = fs.readFileSync(file, "utf8");
      const lines = raw.split(/\r?\n/);
      let changed = false;
      const out = lines.map((line) => {
        if (!line.startsWith("Exec=")) return line;
        if (/(^|\s)--remote-debugging-port(=|\s|$)/.test(line)) return line;
        changed = true;
        const m = line.match(/^(.*?)(\s+%[uUfFdDnNickvm].*)$/);
        if (m) {
          return `${m[1]} --remote-debugging-port=0${m[2]}`;
        }
        return `${line} --remote-debugging-port=0`;
      });
      if (changed) {
        fs.writeFileSync(file, out.join("\n"), "utf8");
      }
    ' "${APP_DESKTOP}"
    echo "✅ 已在保留完整 env 代理前缀的前提下，为 ${APP_DESKTOP_NAME} 安全追加 --remote-debugging-port=0。"
  fi
else
  echo "ℹ️  未找到 ${APPS_DIR}/antigravity-app.desktop 或 antigravity.desktop，跳过桌面启动器 CDP 参数检查。"
fi

# 3. 部署原生轻量级插件（仅 Stop Hook，绝无 PreInvocation）
PLUGIN_DIR="${HOME}/.gemini/config/plugins"
PLUGIN_TARGET="${PLUGIN_DIR}/antigravity-auto-handoff"
mkdir -p "${PLUGIN_DIR}"
chmod +x "${PROJECT_ROOT}/plugin/stop-hook.sh"
if [ -e "${PLUGIN_TARGET}" ] || [ -L "${PLUGIN_TARGET}" ]; then
  rm -rf "${PLUGIN_TARGET}"
fi
ln -s "${PROJECT_ROOT}/plugin" "${PLUGIN_TARGET}"
echo "🔌 已部署轻量级插件到 ${PLUGIN_TARGET}（仅 Stop Hook，零 Prefix Cache 注入）。"

# 4. 初始化运行数据目录
DATA_DIR="${AGY_HANDOFF_HOME:-${HOME}/.gemini/antigravity/auto-handoff}"
mkdir -p "${DATA_DIR}/handoffs" "${DATA_DIR}/locks"
if [ ! -f "${DATA_DIR}/config.json" ]; then
  "${NODE_BIN}" -e '
    const fs = require("node:fs");
    const target = process.argv[1];
    const defaults = {
      enabled: true,
      mode: "auto",
      warnPercent: 75,
      handoffPercent: 85,
      countdownSec: 8,
      switchBehavior: "navigate",
      maxChainDepth: 2,
      copyToClipboard: true,
      desktopNotify: true
    };
    fs.writeFileSync(target, JSON.stringify(defaults, null, 2) + "\n", "utf8");
  ' "${DATA_DIR}/config.json"
  echo "⚙️  已初始化默认配置 ${DATA_DIR}/config.json"
fi

# 5. 安装 CLI 入口与应用菜单快捷方式（默认不生成桌面图标，除非指定 --with-desktop-shortcut）
chmod +x "${PROJECT_ROOT}/bin/agy-handoff.mjs"
INSTALL_DESKTOP_ARGS=("--node-bin" "${NODE_BIN}" "--home" "${HOME}")
if [ "${NO_REPO_DESKTOP}" -eq 1 ]; then
  INSTALL_DESKTOP_ARGS+=("--no-repo-desktop")
fi
if [ "${WITH_DESKTOP_SHORTCUT}" -eq 1 ]; then
  INSTALL_DESKTOP_ARGS+=("--with-desktop-shortcut")
fi
"${NODE_BIN}" "${PROJECT_ROOT}/bin/agy-handoff.mjs" install-desktop "${INSTALL_DESKTOP_ARGS[@]}"

# 6. 生成并启用 systemd --user 服务
SYSTEMD_DIR="${HOME}/.config/systemd/user"
SERVICE_FILE="${SYSTEMD_DIR}/antigravity-auto-handoff.service"
mkdir -p "${SYSTEMD_DIR}"

cat > "${SERVICE_FILE}" <<EOF
[Unit]
Description=Antigravity Auto Handoff Daemon
After=default.target

[Service]
ExecStart="${NODE_BIN}" "${PROJECT_ROOT}/bin/agy-handoff.mjs" daemon
Environment="AGY_HANDOFF_HOME=${DATA_DIR}"
Environment="PATH=${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin"
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
EOF

echo "🧩 已写入 systemd 用户服务文件: ${SERVICE_FILE}"

if [ "${NO_SYSTEMD}" -eq 0 ]; then
  if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    systemctl --user daemon-reload
    systemctl --user enable antigravity-auto-handoff.service >/dev/null 2>&1 || true
    systemctl --user restart antigravity-auto-handoff.service
    echo "✅ systemd --user 服务已启动并设为开机自启 (antigravity-auto-handoff.service)。"
  else
    echo "⚠️ 当前环境无法连接 systemd --user 会话，已跳过服务启动；在应用菜单打开「Antigravity 自动续接助手」或运行 agy-handoff open-panel 时会自动拉起守护进程。"
  fi
else
  echo "ℹ️  已指定 --no-systemd，跳过 systemctl --user 操作。"
fi

echo ""
echo "🎉 安装完成！零基础使用提示："
echo "   • 在系统应用菜单搜索「Antigravity 自动续接助手」、运行 ./点我一键启动或设置.sh，或在 Antigravity「设置 -> 自动续接」中管理配置。"
echo "   • 也可在终端运行: agy-handoff doctor（环境自检）或 agy-handoff open-panel（打开面板）。"

if [ "${OPEN_PANEL}" -eq 1 ]; then
  "${HOME}/.local/bin/agy-handoff" open-panel
fi
