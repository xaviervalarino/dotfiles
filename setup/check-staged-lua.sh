#!/usr/bin/env bash
# Pre-commit check: fail when a staged Lua file does not match .stylua.toml.
# Git runs it through the hook.stylua settings that setup/configs.sh writes.
# core.hooksPath would shadow the Git LFS hooks in .git/hooks.
set -uo pipefail

if ! command -v stylua >/dev/null 2>&1; then
  echo "pre-commit: stylua not found, skipping the Lua format check" >&2
  exit 0
fi

# stylua finds .stylua.toml only from the repo root.
cd "$(git rev-parse --show-toplevel)" || exit 1

failed=()

# Check the staged content, which can differ from the working tree file.
while IFS= read -r -d '' file; do
  git show ":$file" | stylua --check --stdin-filepath "$file" - >/dev/null || failed+=("$file")
done < <(git diff --cached --name-only --diff-filter=ACMR -z -- '*.lua')

if ((${#failed[@]} > 0)); then
  echo "pre-commit: these staged Lua files need formatting. From $PWD, run stylua on them, then git add them:" >&2
  printf '  %s\n' "${failed[@]}" >&2
  exit 1
fi
