#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

stow -Rv mise
mise install 2>/dev/null || true
