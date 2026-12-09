#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
stage=$(mktemp -d dist/.npm-XXXXXX)
trap 'rm -rf "$stage"' EXIT
./scripts/stage-release.sh "$stage"
bun build --target=node --format=esm --define PI_PETS_COMPILED=false \
  --banner='#!/usr/bin/env node' src/cli.ts --outfile "$stage/pipets.js"
chmod +x "$stage/pipets.js"
node --input-type=module - "$stage" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const { name, version, engines, type } = JSON.parse(readFileSync("package.json"));
writeFileSync(process.argv[2] + "/package.json", JSON.stringify({
  name: `@riddlerrr/${name}`, version, engines, type, os: ["linux"], bin: { pipets: "pipets.js" },
  publishConfig: { access: "public" },
  description: "Isolated Docker project workspaces and extensible multi-agent tasks",
  repository: "github:Riddlerrr/pi-pets"
}, null, 2) + "\n");
JS
npm pack "./$stage" --pack-destination dist
