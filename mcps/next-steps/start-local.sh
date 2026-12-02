#!/usr/bin/env bash
set -euo pipefail
# Admit only MCP settings and its trusted Firebase identity credential.
MCP_LOCAL_ENVIRONMENT=()
while IFS= read -r name; do
  case "$name" in
    PATH|HOME|PNPM_HOME|GOOGLE_APPLICATION_JSON|MCP_*) MCP_LOCAL_ENVIRONMENT+=("$name=${!name}") ;;
  esac
done < <(compgen -e)
case "${1:-serve}" in
  serve) exec env -i "${MCP_LOCAL_ENVIRONMENT[@]}" NX_LOAD_DOT_ENV_FILES=false pnpm exec tsx watch mcps/next-steps/src/index.ts ;;
  start) exec env -i "${MCP_LOCAL_ENVIRONMENT[@]}" NX_LOAD_DOT_ENV_FILES=false node dist/mcps/next-steps/main.cjs ;;
  *) exit 1 ;;
esac
