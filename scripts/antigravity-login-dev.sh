#!/usr/bin/env bash
set -euo pipefail
exec "$(dirname "$0")/../pistick-dev" auth login antigravity-acp
