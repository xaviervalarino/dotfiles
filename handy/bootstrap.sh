#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Handy keeps its database and recordings beside hooks/; real directories keep them out of the repo
mkdir -p "$HOME/Library/Application Support/com.pais.handy/hooks"
stow -Rv handy
