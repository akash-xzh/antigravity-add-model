#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --check|--restore|--help|-h) SKIP_BUILD=1; break ;;
  esac
done
if [ "$SKIP_BUILD" -eq 0 ]; then
  (cd "$SCRIPT_DIR" && npm run build)
fi
exec node "$SCRIPT_DIR/scripts/deploy.mjs" "$@"
