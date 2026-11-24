#!/usr/bin/env bash
# Builds ~/Applications/CustomAppIcons.app and loads the launchd agent that opens it when a watched app changes.
set -euo pipefail

DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
APP="$HOME/Applications/CustomAppIcons.app"
LABEL=local.dotfiles.custom-app-icons

# App Management access belongs to the built app's ad-hoc signature, so a rebuild requires granting access again.
# Delete the app to rebuild it after editing CustomAppIcons.applescript.
if [ ! -d "$APP" ]; then
  mkdir -p "$HOME/Applications"
  osacompile -o "$APP" "$DIR/CustomAppIcons.applescript"
  # osacompile names the executable "applet" and sets no bundle ID, so App Management would list it as "applet"
  mv "$APP/Contents/MacOS/applet" "$APP/Contents/MacOS/CustomAppIcons"
  plutil -replace CFBundleExecutable -string CustomAppIcons "$APP/Contents/Info.plist"
  plutil -insert CFBundleIdentifier -string local.dotfiles.CustomAppIcons "$APP/Contents/Info.plist"
  codesign --force -s - "$APP"
  echo "Enable CustomAppIcons in System Settings > Privacy & Security > App Management"
fi

# A real ~/Library/LaunchAgents keeps stow from replacing the folder with a symlink
mkdir -p "$HOME/Library/LaunchAgents"
stow -Rv -d "$DIR/.." -t "$HOME" --ignore='^bootstrap\.sh' --ignore='^CustomAppIcons\.applescript' --ignore='^icons' custom-app-icons

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/$LABEL.plist"
