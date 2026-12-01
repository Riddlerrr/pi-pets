#!/usr/bin/env bash
set -euo pipefail
mkdir -p "$1/share/skills" "$1/share/antigravity"
cp antigravity/{Dockerfile,.dockerignore,package*.json,*.mjs} "$1/share/antigravity/"
cp -R skills/pi-stick "$1/share/skills/"
cp -R project-template Dockerfile .dockerignore package.json package-lock.json \
  runtime prompts action.schema.json "$1/share/"
cp README.md CHANGELOG.md "$1/"
