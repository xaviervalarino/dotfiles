#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

stow -Rv tealdeer
tldr --update 2>/dev/null || true
