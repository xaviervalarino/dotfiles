#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

stow -Rv bat
bat cache --build
