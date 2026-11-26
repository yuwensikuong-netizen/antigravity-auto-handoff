#!/usr/bin/env bash
# Antigravity Auto Handoff - 轻量级 Stop Hook
# 永远仅输出 {} 且不注入任何消息，零注入保护 Prefix Cache。

set +e

INPUT=""
if [ ! -t 0 ]; then
  INPUT="$(cat 2>/dev/null || true)"
fi

DATA_DIR="${AGY_HANDOFF_HOME:-${HOME}/.gemini/antigravity/auto-handoff}"
BRIDGE_FILE="${DATA_DIR}/bridge.json"

if [ -f "${BRIDGE_FILE}" ] && command -v curl >/dev/null 2>&1; then
  BRIDGE_COMPACT="$(tr -d '\r\n' < "${BRIDGE_FILE}" 2>/dev/null || true)"
  PORT="$(printf '%s' "${BRIDGE_COMPACT}" | sed -n 's/.*"port"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' | head -n 1)"
  TOKEN="$(printf '%s' "${BRIDGE_COMPACT}" | sed -n 's/.*"token"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  CID=""
  if [ -n "${INPUT}" ]; then
    INPUT_COMPACT="$(printf '%s' "${INPUT}" | tr -d '\r\n')"
    CID="$(printf '%s' "${INPUT_COMPACT}" | sed -n 's/.*"conversationId"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1 | tr -cd 'A-Za-z0-9_-')"
  fi

  if [ -n "${PORT}" ] && [ -n "${TOKEN}" ]; then
    if [ -n "${CID}" ]; then
      PAYLOAD="{\"action\":\"notifyStop\",\"conversationId\":\"${CID}\"}"
    else
      PAYLOAD='{"action":"notifyStop"}'
    fi
    curl -sS --noproxy '*' -X POST "http://127.0.0.1:${PORT}/api/action" \
      --connect-timeout 1 \
      --max-time 2 \
      -H "Content-Type: application/json" \
      -H "X-Handoff-Token: ${TOKEN}" \
      -H "Origin: http://127.0.0.1:${PORT}" \
      -d "${PAYLOAD}" >/dev/null 2>&1 || true
  fi
fi

printf '{}\n'
exit 0
