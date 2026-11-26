#!/usr/bin/env bash
# Antigravity 自动续接助手 - 干净卸载脚本
# 绝对红线：
#   1. 绝不删除或修改 antigravity-app.desktop 及其中的代理环境变量（HTTPS_PROXY 等）。
#   2. 绝不影响或触碰 antigravity-codex-theme 服务与文件。
#   3. 绝不终止运行中的 Antigravity IDE 或 language_server。

set -euo pipefail

NO_SYSTEMD=0
PURGE_DATA=0
ASSUME_YES=0

while [ $# -gt 0 ]; do
  case "$1" in
    --no-systemd)
      NO_SYSTEMD=1
      shift
      ;;
    --purge-data)
      PURGE_DATA=1
      shift
      ;;
    -y|--yes)
      ASSUME_YES=1
      shift
      ;;
    -h|--help)
      cat <<'EOF'
用法: bash scripts/uninstall-linux.sh [选项]
  --purge-data   一并删除 ~/.gemini/antigravity/auto-handoff 中的配置与交接存档
  --no-systemd   跳过 systemctl --user 停用操作（适用于容器/测试环境）
  -y, --yes      跳过交互确认直接执行
EOF
      exit 0
      ;;
    *)
      echo "⚠️ 忽略未知参数: $1"
      shift
      ;;
  esac
done

DATA_DIR="${AGY_HANDOFF_HOME:-${HOME}/.gemini/antigravity/auto-handoff}"

echo "🧹 开始卸载 Antigravity 自动续接助手..."

# 1. 停止并移除 systemd --user 服务（仅限本助手自身服务）
SERVICE_FILE="${HOME}/.config/systemd/user/antigravity-auto-handoff.service"
if [ "${NO_SYSTEMD}" -eq 0 ] && command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  systemctl --user disable --now antigravity-auto-handoff.service >/dev/null 2>&1 || true
fi
if [ -f "${SERVICE_FILE}" ] || [ -L "${SERVICE_FILE}" ]; then
  rm -f "${SERVICE_FILE}"
  echo "🗑️  已移除服务文件: ${SERVICE_FILE}"
fi
if [ "${NO_SYSTEMD}" -eq 0 ] && command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  systemctl --user daemon-reload >/dev/null 2>&1 || true
fi

# 2. 若有残留的自身 daemon.pid，仅核实确为 agy-handoff 进程后再温和结束
PID_FILE="${DATA_DIR}/daemon.pid"
if [ -f "${PID_FILE}" ]; then
  OLD_PID="$(tr -cd '0-9' < "${PID_FILE}" || true)"
  if [ -n "${OLD_PID}" ] && [ -r "/proc/${OLD_PID}/cmdline" ]; then
    CMDLINE="$(tr '\0' ' ' < "/proc/${OLD_PID}/cmdline" 2>/dev/null || true)"
    case "${CMDLINE}" in
      *agy-handoff*)
        kill -TERM "${OLD_PID}" >/dev/null 2>&1 || true
        sleep 0.3
        echo "🛑 已停止残留守护进程 (PID: ${OLD_PID})"
        ;;
    esac
  fi
fi

# 3. 移除原生插件链接
PLUGIN_TARGET="${HOME}/.gemini/config/plugins/antigravity-auto-handoff"
if [ -e "${PLUGIN_TARGET}" ] || [ -L "${PLUGIN_TARGET}" ]; then
  rm -rf "${PLUGIN_TARGET}"
  echo "🗑️  已移除插件: ${PLUGIN_TARGET}"
fi

# 4. 移除 CLI 包装入口（绝不删除 ~/.local/bin/node）
CLI_WRAPPER="${HOME}/.local/bin/agy-handoff"
if [ -e "${CLI_WRAPPER}" ] || [ -L "${CLI_WRAPPER}" ]; then
  rm -f "${CLI_WRAPPER}"
  echo "🗑️  已移除 CLI 入口: ${CLI_WRAPPER}"
fi

# 5. 移除应用菜单与桌面快捷方式（绝不触碰 antigravity-app.desktop）
MENU_DESKTOP="${HOME}/.local/share/applications/antigravity-auto-handoff.desktop"
if [ -e "${MENU_DESKTOP}" ] || [ -L "${MENU_DESKTOP}" ]; then
  rm -f "${MENU_DESKTOP}"
  echo "🗑️  已移除菜单快捷方式: ${MENU_DESKTOP}"
fi

DESKTOP_CANDIDATES=("${HOME}/桌面/Antigravity 自动续接助手.desktop" "${HOME}/Desktop/Antigravity 自动续接助手.desktop")
if command -v xdg-user-dir >/dev/null 2>&1; then
  XDG_DESKTOP="$(xdg-user-dir DESKTOP 2>/dev/null || true)"
  if [ -n "${XDG_DESKTOP}" ] && [ "${XDG_DESKTOP}" != "${HOME}" ]; then
    DESKTOP_CANDIDATES+=("${XDG_DESKTOP}/Antigravity 自动续接助手.desktop")
  fi
fi
for dfile in "${DESKTOP_CANDIDATES[@]}"; do
  if [ -e "${dfile}" ] || [ -L "${dfile}" ]; then
    rm -f "${dfile}"
    echo "🗑️  已移除桌面快捷方式: ${dfile}"
  fi
done

# 6. 处理运行数据目录（默认保留配置与交接存档，--purge-data 才全删）
if [ -d "${DATA_DIR}" ]; then
  if [ "${PURGE_DATA}" -eq 1 ]; then
    if [ "${ASSUME_YES}" -eq 0 ] && [ -t 0 ]; then
      printf '是否确认彻底删除 %s（包含个人配置与交接归档）？[y/N] ' "${DATA_DIR}"
      read -r ans || ans="n"
      case "${ans}" in
        y|Y|yes|YES)
          rm -rf "${DATA_DIR}"
          echo "🗑️  已彻底清理数据目录: ${DATA_DIR}"
          ;;
        *)
          rm -f "${DATA_DIR}/bridge.json" "${DATA_DIR}/daemon.pid"
          rm -rf "${DATA_DIR}/locks"
          echo "ℹ️  已取消全删，已保留配置与归档: ${DATA_DIR}"
          ;;
      esac
    else
      rm -rf "${DATA_DIR}"
      echo "🗑️  已彻底清理数据目录: ${DATA_DIR}"
    fi
  else
    rm -f "${DATA_DIR}/bridge.json" "${DATA_DIR}/daemon.pid"
    rm -rf "${DATA_DIR}/locks"
    echo "💾 已清理临时运行文件，保留您的个人配置与交接存档: ${DATA_DIR}"
    echo "   （如需连同配置与归档一并删除，请追加 --purge-data 参数）"
  fi
fi

echo ""
echo "✅ Antigravity 自动续接助手已干净卸载。"
echo "🛡️  您的 antigravity-app.desktop 代理配置与 antigravity-codex-theme 均完好无损。"
