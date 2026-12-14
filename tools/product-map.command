#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

if [ "${1:-}" != --guide ]; then
  if [ -f floorplan/index.html ]; then
    exec open floorplan/index.html
  fi
  echo "No Floorplan map here yet. Opening the journey guide. See openspec/README.md to build a map."
fi
bun scripts/gen/product-map.mjs
exec open .journeys/product-map.html
