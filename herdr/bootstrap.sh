#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Herdr keeps sockets and session state beside config.toml; real directories keep them out of the repo
mkdir -p "${XDG_CONFIG_HOME:-$HOME/.config}/herdr" "${XDG_CONFIG_HOME:-$HOME/.config}/herdr-core"
stow -Rv herdr
