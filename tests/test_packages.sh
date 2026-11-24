#!/usr/bin/env bash
# Fails when a package folder (a dot-* child or an executable bootstrap.sh) is missing from PACKAGES in setup/configs.sh, or the reverse.
set -euo pipefail
cd "$(dirname "$0")/.."

eval "$(sed -n '/^PACKAGES=(/,/^)/p' setup/configs.sh)"
listed=$(printf '%s\n' "${PACKAGES[@]}" | sort)
# zsh is stowed before the loop because it exports the env later packages need
found=$(for d in */; do
  d=${d%/}
  if [ "$d" != zsh ] && { [ -x "$d/bootstrap.sh" ] || compgen -G "$d/dot-*" >/dev/null; }; then echo "$d"; fi
done | sort)

diff <(echo "$listed") <(echo "$found") && echo "PACKAGES matches the package folders"
