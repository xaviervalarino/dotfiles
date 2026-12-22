#!/usr/bin/env bash
# Builds ~/Applications/MarkdownGlow.app and makes it the default app for Markdown files.
# The app runs ~/.local/bin/md-open, which shows the file in glow in Rex or Ghostty.
set -euo pipefail

DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
APP="$HOME/Applications/MarkdownGlow.app"
BUNDLE_ID=local.dotfiles.MarkdownGlow
PLIST="$APP/Contents/Info.plist"

rm -rf "$APP"
mkdir -p "$HOME/Applications"
osacompile -o "$APP" "$DIR/MarkdownGlow.applescript"

# osacompile names the executable "droplet" (a script with an open handler) and sets no bundle ID
mv "$APP/Contents/MacOS/droplet" "$APP/Contents/MacOS/MarkdownGlow"
plutil -replace CFBundleExecutable -string MarkdownGlow "$PLIST"
plutil -insert CFBundleIdentifier -string "$BUNDLE_ID" "$PLIST"
# No Dock icon while the applet runs
plutil -insert LSUIElement -bool true "$PLIST"
# Declare Markdown files so Launch Services accepts the app as their default
plutil -replace CFBundleDocumentTypes -json '[{
  "CFBundleTypeName": "Markdown",
  "CFBundleTypeRole": "Viewer",
  "LSHandlerRank": "Alternate",
  "LSItemContentTypes": ["net.daringfireball.markdown"]
}]' "$PLIST"
codesign --force -s - "$APP"

/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -f "$APP"

# Launch Services has no command-line tool for default apps, so ask NSWorkspace
APP="$APP" swift - <<'EOF'
import AppKit
import UniformTypeIdentifiers

let app = URL(fileURLWithPath: ProcessInfo.processInfo.environment["APP"]!)
let markdown = UTType("net.daringfireball.markdown")!
var finished = false
NSWorkspace.shared.setDefaultApplication(at: app, toOpen: markdown) { error in
  if let error { print("Could not set the Markdown default: \(error.localizedDescription)") }
  finished = true
}
while !finished { RunLoop.main.run(until: Date().addingTimeInterval(0.1)) }
EOF
