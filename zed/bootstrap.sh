#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Zed keeps its prompt library and user themes beside settings.json; a real directory keeps them out of the repo
mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}/zed"
stow -Rv zed
