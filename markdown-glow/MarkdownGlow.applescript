-- Default app for Markdown files: hands each opened file to md-open, which shows it in glow
on open theFiles
	set args to ""
	repeat with f in theFiles
		set args to args & " " & quoted form of POSIX path of f
	end repeat
	do shell script "$HOME/.local/bin/md-open" & args & " > /dev/null 2>&1"
end open
