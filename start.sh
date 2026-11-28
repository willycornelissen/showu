#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ELECTRON_BIN="$(command -v electron || echo /usr/bin/electron)"

if [[ ! -x "$ELECTRON_BIN" && ! -f "$ELECTRON_BIN" ]]; then
  echo "Error: electron binary not found." >&2
  exit 1
fi

exec "$ELECTRON_BIN" "$APP_DIR" "$@"
