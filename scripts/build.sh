#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
echo "==> typecheck"
bun run typecheck
echo "==> build"
bun build src/index.ts --compile --minify --outfile dist/csswitch
echo "==> install to ~/.local/bin"
cp dist/csswitch ~/.local/bin/csswitch
chmod +x ~/.local/bin/csswitch
echo "==> done: $(which csswitch)"
