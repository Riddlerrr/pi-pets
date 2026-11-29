#!/usr/bin/env bash
# Exercise bootstrap and (in binary release tests) self-update without GitHub or Docker.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export HOME="$tmp/home" PATH="$tmp/bin:$PATH" LC_ALL=C
unset PI_STICK_HOME PI_STICK_DEV
mkdir -p "$HOME" "$tmp/bin"
cp scripts/install.sh "$tmp/install.sh"
./scripts/stage-release.sh "$tmp/pi-stick"
version=$(node -p 'require("./package.json").version')
cli="$HOME/.local/bin/pistick"
app="$HOME/custom install"
export ARCHIVE="$tmp/release.tar.gz" META="$tmp/meta" LOG="$tmp/calls"
cat > "$tmp/bin/curl" <<'SH'
#!/usr/bin/env bash
set -eu
echo "curl $*" >> "$LOG"
case "$*" in
  *releases/latest/download/*.sha256*) sha256sum "$ARCHIVE" > "${!#}" ;;
  *releases/latest/download/*) cp "$ARCHIVE" "${!#}" ;;
  *api.github.com/repos/Riddlerrr/pi-stick/releases/latest) cat "$META" ;;
  *github.com/Riddlerrr/pi-stick/releases/download/v*) cp "$ARCHIVE" "${!#}" ;;
  *) exit 2 ;;
esac
SH
printf '#!/bin/sh\necho "$*" >> "$LOG"\necho "Docker failed: $1" >&2\nexit 1\n' > "$tmp/bin/docker"
chmod +x "$tmp/bin/curl" "$tmp/bin/docker"
pack() { tar czf "$ARCHIVE" -C "$tmp" pi-stick; }
install_with() { printf '%b' "$1" | "$tmp/install.sh" > "$tmp/log" 2>&1; }
if [[ ${PI_STICK_TEST_BINARY:-} == */pistick ]]; then
  cp "$PI_STICK_TEST_BINARY" "$tmp/pi-stick/pistick"
else
  printf '#!/bin/sh\ncase "$*" in version) echo %s;; *) exit 1;; esac\n' "$version" > "$tmp/pi-stick/pistick"
fi
chmod +x "$tmp/pi-stick/pistick"
pack
ln -s "$HOME/missing" "$HOME/dangling"
: > "$LOG"
for invalid in "$cli" "$cli/data" "$HOME/.local/bin" "$HOME/.local" "$HOME/dangling///"; do
  if install_with "$invalid\nn\n"; then exit 1; fi
  test ! -s "$LOG"
  test ! -e "$HOME/.local"
  test ! -e "$HOME/missing"
done
install_with "$app\nn\n"
test "$(readlink "$app/current")" = "releases/$version"
test "$("$cli" version)" = "$version"
cmp prompts/SYSTEM.md "$app/current/share/prompts/SYSTEM.md"
cmp skills/pi-stick/SKILL.md "$app/current/share/skills/pi-stick/SKILL.md"
for dir in projects actions state; do touch "$app/$dir/keep"; done
if install_with "$app\nn\n"; then exit 1; fi
grep -F 'Launcher already exists' "$tmp/log"
if [[ ${PI_STICK_TEST_BINARY:-} != */pistick ]]; then exit 0; fi

"$cli" create action sample
test "$(node -p 'require(process.argv[1]).$schema' "$app/actions/sample/action.json")" = '../../current/share/action.schema.json'
printf '{"projects_dir":"%s"}\n' "$app/releases/workspaces" > "$app/settings.json"
if "$cli" projects > "$tmp/log" 2>&1; then exit 1; fi
grep -F 'Choose a dedicated projects directory outside pi-stick release assets' "$tmp/log"
rm "$app/settings.json"

name="pi-stick-linux-$(node -p 'process.arch').tar.gz"
metadata() {
  printf '{"tag_name":"v%s","draft":false,"prerelease":false,"assets":[{"name":"%s","digest":"sha256:%s"}]}\n' \
    "$1" "$name" "$(sha256sum "$ARCHIVE" | cut -d' ' -f1)" > "$META"
}
metadata "$version"
: > "$LOG"
run="$app/state/runs/11111111111111111111111111111111"
mkdir "$run"
if flock "$run/lock" "$cli" update > "$tmp/log" 2>&1; then exit 1; fi
grep -F 'active task runs' "$tmp/log"
test ! -s "$LOG"
"$cli" update > "$tmp/log" 2>&1
grep -F 'no newer stable release' "$tmp/log"
if grep -Eq 'Cannot inspect|Docker failed: image' "$tmp/log"; then exit 1; fi
grep -Fx 'Docker failed: build' "$tmp/log"
grep -Fx 'Warning: CLI is current but the agent image could not be rebuilt. Retry: pistick containers build' "$tmp/log"
grep -F 'build --label' "$LOG"
metadata 0.0.0
"$cli" update > "$tmp/log" 2>&1
test "$("$cli" version)" = "$version"
if flock "$app/releases" "$cli" update > "$tmp/log" 2>&1; then exit 1; fi
grep -F 'installation is busy' "$tmp/log"
next=999.0.0
metadata "$next"
printf 'corrupt' >> "$ARCHIVE"
if "$cli" update > "$tmp/log" 2>&1; then exit 1; fi
grep -F 'digest mismatch' "$tmp/log"
test "$("$cli" version)" = "$version"
pack
metadata "$next"
if "$cli" update > "$tmp/log" 2>&1; then exit 1; fi
grep -F 'do not match the release tag' "$tmp/log"
test "$("$cli" version)" = "$version"
# Make the candidate distinguishable: only the activated CLI says its image already matches.
printf '#!/bin/sh\ncase "$*" in version) echo %s;; "containers status") test ! -f "$HOME/docker-offline" || exit 1; echo "new image matches";; *) exit 1;; esac\n' "$next" > "$tmp/pi-stick/pistick"
printf '{"version":"%s"}\n' "$next" > "$tmp/pi-stick/share/package.json"
chmod +x "$tmp/pi-stick/share/project-template/setup-project"
pack
metadata "$next"
"$cli" update > "$tmp/log" 2>&1
grep -F "Updated pi-stick: $version" "$tmp/log"
grep -F 'new image matches' "$tmp/log"
test "$("$cli" version)" = "$next"
test "$(readlink "$app/current")" = "releases/$next"
# Simulate interruption between directory publication and current activation, then a Docker failure.
ln -sfnT "releases/$version" "$app/current"
chmod -x "$app/releases/$next/share/project-template/setup-project"
touch "$HOME/docker-offline"
"$cli" update > "$tmp/log" 2>&1
grep -F "Updated pi-stick: $version" "$tmp/log"
grep -F "Retry: pistick containers build" "$tmp/log"
test "$("$cli" version)" = "$next"
test -x "$app/current/share/project-template/setup-project"
if PI_STICK_HOME="$app" "$app/releases/$version/pistick" update > "$tmp/log" 2>&1; then exit 1; fi
grep -F 'not the current managed release' "$tmp/log"
for dir in projects actions state; do test -f "$app/$dir/keep"; done
