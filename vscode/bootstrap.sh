#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

USER_DIR="$HOME/Library/Application Support/Code/User"
if [ ! -d "$USER_DIR" ]; then
  echo "vscode: skipped, $USER_DIR does not exist until VS Code runs once"
  exit 0
fi

# Older setups linked these with ln -sf, and stow refuses to replace links it does not own.
# A regular file is left alone, so stow reports the conflict instead of overwriting local settings.
for f in settings.json keybindings.json; do
  if [ -L "$USER_DIR/$f" ]; then rm "$USER_DIR/$f"; fi
done
stow -Rv --ignore='^extensions\.txt' vscode
if command -v code >/dev/null; then
  xargs -n 1 code --install-extension < vscode/extensions.txt 2>/dev/null || true
fi
