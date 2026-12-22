#!/usr/bin/env bash

SCRIPT_DIR=$( cd -- "$( dirname -- "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )
cd "$SCRIPT_DIR" && cd .. || exit 1

# Check staged Lua formatting before each commit in this repo
git config hook.stylua.event pre-commit
git config hook.stylua.command setup/check-staged-lua.sh

# Scaffold XDG directory structure before stowing
# (ensures ~/.config is a real directory, not a symlink to a single stowed folder)
export XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
export XDG_DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
export XDG_STATE_HOME="${XDG_STATE_HOME:-$HOME/.local/state}"
export XDG_CACHE_HOME="${XDG_CACHE_HOME:-$HOME/.cache}"

mkdir -p "$XDG_CONFIG_HOME"
mkdir -p "$HOME/.local/bin"
mkdir -p "$XDG_DATA_HOME/zsh"
mkdir -p "$XDG_STATE_HOME/zsh"
mkdir -p "$XDG_CACHE_HOME"

stow -Rv zsh
# export ENV
source "$HOME/.zshenv" 2>/dev/null || true
source "$HOME/.zprofile" 2>/dev/null || true
[ -f "$HOME/.zsh_history" ] && [ ! -f "$XDG_DATA_HOME/zsh/history" ] && cp "$HOME/.zsh_history" "$XDG_DATA_HOME/zsh/history"

# fuzzy finder
yes | "$HOMEBREW_PREFIX/opt/fzf/install"

# A package with an executable bootstrap.sh runs it, and the script stows the package itself.
# mise comes first: it installs go, which agents/bootstrap.sh needs to build the agent hooks.
PACKAGES=(
  mise wezterm ghostty rex herdr karabiner hammerspoon bat docker git glow js
  scripts stylua tealdeer nvim zed vscode handy custom-app-icons markdown-glow zen agents
)

failed=()
for pkg in "${PACKAGES[@]}"; do
  if [ -x "$pkg/bootstrap.sh" ]; then
    "./$pkg/bootstrap.sh" || failed+=("$pkg")
  else
    stow -Rv "$pkg" || failed+=("$pkg")
  fi
done

if [ ${#failed[@]} -gt 0 ]; then
  echo "Setup failed for: ${failed[*]}" >&2
  exit 1
fi
