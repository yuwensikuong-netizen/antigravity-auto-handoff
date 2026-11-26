#!/usr/bin/env bash
# Antigravity 自动续接助手 - 零门槛一键安装/打开控制面板脚本
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ ! -x "${HOME}/.local/bin/agy-handoff" ]; then
  bash "${SCRIPT_DIR}/scripts/install-linux.sh" --open-panel
else
  "${HOME}/.local/bin/agy-handoff" open-panel
fi
