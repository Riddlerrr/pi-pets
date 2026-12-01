#!/usr/bin/env bash
# Offline: use an already-built local Node image (pi-stick:dev by default).
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export REAL_DOCKER
REAL_DOCKER=$(command -v docker)

# Exercise the CLI's actual login argv, but skip the build, network, profile and OAuth command.
cat > "$tmp/docker" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
[[ $1 != build ]] || exit 0
[[ $1 == run ]]
shift
args=()
while [[ $1 != pi-stick-acp:dev ]]; do
  case $1 in
    --mount) shift 2 ;;
    --network) args+=(--network none); shift 2 ;;
    *) args+=("$1"); shift ;;
  esac
done
exec "$REAL_DOCKER" run "${args[@]}" "${PI_STICK_IMAGE:-pi-stick:dev}" node -e '
  const assert = require("node:assert/strict");
  const { writeFileSync } = require("node:fs");
  const { spawnSync } = require("node:child_process");
  assert.notEqual(process.getuid(), 0);
  function executeHelper(dir) {
    const path = dir + "/browser-helper";
    writeFileSync(path, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    return spawnSync(path);
  }
  const login = executeHelper(require("node:os").tmpdir());
  if (login.error) throw login.error;
  assert.equal(login.status, 0);
  assert.equal(executeHelper("/tmp").error?.code, "EACCES");
'
SH
chmod 0700 "$tmp/docker"
PATH="$tmp:$PATH" PI_STICK_DEV_HOME="$tmp/dev" script -qec './pistick-dev auth login antigravity-acp' /dev/null </dev/null
