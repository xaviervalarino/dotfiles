#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

stow -Rv karabiner
# The console user server does not exist until Karabiner-Elements has launched once
launchctl kickstart -k "gui/$(id -u)/org.pqrs.karabiner.karabiner_console_user_server" 2>/dev/null || true
# goku reads GOKU_EDN_CONFIG_FILE, exported by zsh/dot-zshenv
goku 2>/dev/null || true
