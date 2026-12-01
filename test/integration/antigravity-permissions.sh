#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

tmp=$(mktemp -d)
image="pi-stick-antigravity-test:${tmp##*/}"
trap 'docker image rm "$image" >/dev/null 2>&1 || :; rm -rf "$tmp"' EXIT

cp -R antigravity/. "$tmp/"
chmod 0600 "$tmp"/package*.json "$tmp"/*.mjs
docker build -t "$image" "$tmp"
docker run --rm --network none "$image" node -e '
  const fs = require("node:fs");
  if (process.getuid() === 0) throw Error("expected a non-root image user");
  for (const file of ["service.mjs", "package.json", "package-lock.json"])
    fs.readFileSync("/app/" + file);
'
