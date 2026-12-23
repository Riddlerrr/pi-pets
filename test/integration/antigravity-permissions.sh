#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

tmp=$(mktemp -d)
image="pi-pets-antigravity-test:${tmp##*/}"
trap 'docker image rm "$image" >/dev/null 2>&1 || :; rm -rf "$tmp"' EXIT

cp -R antigravity/. "$tmp/"
chmod 0600 "$tmp"/package*.json "$tmp"/*.mjs
docker build -t "$image" "$tmp"
docker run --rm --network none --workdir /app "$image" node --input-type=module -e '
  import assert from "node:assert/strict";
  import fs from "node:fs";
  import { createJiti } from "jiti";
  if (process.getuid() === 0) throw Error("expected a non-root image user");
  for (const file of ["service.mjs", "package.json", "package-lock.json"])
    fs.readFileSync("/app/" + file);

  const jiti = createJiti("/app/service.mjs");
  const { AntigravityAcpConnection } = await jiti.import("./node_modules/pi-antigravity-acp-provider/src/acp/connection.ts");
  const acp = new AntigravityAcpConnection({ cwd: "/tmp" });
  try {
    await acp.initialize();
    assert.deepEqual(acp.sessionToolMetadata.antigravity.enabledTools, []);
  } finally {
    await acp.close();
  }
'
