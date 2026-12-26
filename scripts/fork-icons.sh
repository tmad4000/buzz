#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Hermit pins uv; inline script metadata pins Python and its packages exactly.
# Needs the system Cairo library (libcairo2).
exec "$ROOT/bin/uv" run --managed-python --python 3.14.3 \
  --script "$ROOT/scripts/generate-fork-icons.py" "$@"
