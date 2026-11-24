-- Sets icons/<App>.png as the custom icon of /Applications/<App>.app for each PNG.
-- Apps that already have a custom icon are skipped, so the icon write does not retrigger the launchd watcher.
-- App Management access belongs to the compiled app: editing this file and rebuilding requires granting access again.
set iconDir to POSIX path of (path to home folder) & "dotfiles/custom-app-icons/icons"
set logFile to quoted form of (POSIX path of (path to library folder from user domain) & "Logs/CustomAppIcons.log")
set fileicon to "/opt/homebrew/bin/fileicon"

repeat with appName in paragraphs of (do shell script "ls " & quoted form of iconDir & " | sed -n 's/\\.png$//p'")
	set appPath to quoted form of ("/Applications/" & appName & ".app")
	set pngPath to quoted form of (iconDir & "/" & appName & ".png")
	do shell script "[ ! -d " & appPath & " ] || " & fileicon & " test " & appPath & " >/dev/null || " & fileicon & " set " & appPath & " " & pngPath & " >> " & logFile & " 2>&1 || true"
end repeat
