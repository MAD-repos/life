#!/usr/bin/env bash
set -euo pipefail
unset GITHUB_TOKEN GH_TOKEN
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
exec python3 "$ROOT/scripts/doors/publication.py" direct "$@"
