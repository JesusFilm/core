#!/usr/bin/env bash
set -euo pipefail

PORT="${AGENTS_PROTO_PORT:-4620}"
PROJECT="${HELM_PROJECT:-core}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"

if [ -f /.dockerenv ]; then
  cd "$APP_DIR"
  exec pnpm exec next dev --webpack -p "$PORT" -H "$(hostname -i | awk '{print $1}')"
fi

if [ "${1:-}" = "off" ]; then
  tailscale serve --https="$PORT" off
  exit 0
fi

HELM_BIN="$(command -v helm-go || command -v helm)"
host_port="$("$HELM_BIN" forward "$PROJECT" "$PORT" | awk -v p="$PORT" '$1 == p {split($3, a, ":"); print a[2]}')"
host_port="${host_port:-$("$HELM_BIN" forward "$PROJECT" | awk -v p="$PORT" '$1 == p {split($3, a, ":"); print a[2]}')}"
if [ -z "$host_port" ]; then
  echo "helm forward did not report a host port for container port $PORT" >&2
  exit 1
fi

tailscale serve --bg --https="$PORT" "http://127.0.0.1:$host_port"

dns="$(tailscale status --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')"
url="https://$dns:$PORT/agents"
curl -fsS -o /dev/null -w "local  127.0.0.1:$host_port %{http_code}\n" "http://127.0.0.1:$host_port/agents"
curl -fsS -o /dev/null -w "tailnet $url %{http_code}\n" "$url"
curl -fsS "https://$dns:$PORT/agents/v1/media/1_jf6102-0-0/es" -H 'x-api-key: demo' | head -c 120
echo
echo "$url"
