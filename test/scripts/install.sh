#!/usr/bin/env bash
# Exercise bootstrap and (in binary release tests) self-update without GitHub or Docker.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export HOME="$tmp/home" PATH="$tmp/bin:$PATH" LC_ALL=C
unset PI_PETS_HOME PI_PETS_DEV
mkdir -p "$HOME" "$tmp/bin"
cp scripts/install.sh "$tmp/install.sh"
./scripts/stage-release.sh "$tmp/pi-pets"
version=$(node -p 'require("./package.json").version')
cli="$HOME/.local/bin/pipets"
app="$HOME/custom install"
export ARCHIVE="$tmp/release.tar.gz" META="$tmp/meta" LOG="$tmp/calls"
cat > "$tmp/bin/curl" <<'SH'
#!/usr/bin/env bash
set -eu
echo "curl $*" >> "$LOG"
case "$*" in
  *releases/latest/download/*.sha256*) sha256sum "$ARCHIVE" > "${!#}" ;;
  *releases/latest/download/*) cp "$ARCHIVE" "${!#}" ;;
  *api.github.com/repos/Riddlerrr/pi-pets/releases/latest) cat "$META" ;;
  *github.com/Riddlerrr/pi-pets/releases/download/v*) cp "$ARCHIVE" "${!#}" ;;
  *) exit 2 ;;
esac
SH
printf '#!/bin/sh\necho "$*" >> "$LOG"\necho "Docker failed: $1" >&2\nexit 1\n' > "$tmp/bin/docker"
chmod +x "$tmp/bin/curl" "$tmp/bin/docker"
pack() { tar czf "$ARCHIVE" -C "$tmp" pi-pets; }
install_with() { printf '%b' "$1" | "$tmp/install.sh" > "$tmp/log" 2>&1; }
if [[ ${PI_PETS_TEST_BINARY:-} == */pipets ]]; then
  cp "$PI_PETS_TEST_BINARY" "$tmp/pi-pets/pipets"
else
  printf '#!/bin/sh\ncase "$*" in version) echo %s;; "containers status") echo "Cannot inspect pi-pets:current" >&2; exit 1;; *) exit 1;; esac\n' "$version" > "$tmp/pi-pets/pipets"
fi
chmod +x "$tmp/pi-pets/pipets"
pack
ln -s "$HOME/missing" "$HOME/dangling"
: > "$LOG"
for invalid in "$cli" "$cli/data" "$HOME/.local/bin" "$HOME/.local" "$HOME/dangling///"; do
  if install_with "$invalid\nn\n"; then exit 1; fi
  test ! -s "$LOG"
  test ! -e "$HOME/.local"
  test ! -e "$HOME/missing"
done
# A fresh default install ignores the old launcher, environment and data home.
(
  export HOME="$tmp/legacy-home" PI_STICK_HOME="$tmp/legacy-home/pi-stick"
  mkdir -p "$HOME/.local/bin" "$PI_STICK_HOME"
  printf 'old launcher\n' > "$HOME/.local/bin/pistick"
  printf 'old settings\n' > "$PI_STICK_HOME/settings.json"
  install_with '\nn\n'
  test "$("$HOME/.local/bin/pipets" version)" = "$version"
  test -L "$HOME/pi-pets/current"
  grep -qxF 'old launcher' "$HOME/.local/bin/pistick"
  grep -qxF 'old settings' "$PI_STICK_HOME/settings.json"
)
install_with "$app\nn\n"
if grep -Eq 'Cannot inspect|Docker failed: image' "$tmp/log"; then exit 1; fi
grep -F 'Build the pi-pets agent Docker image' "$tmp/log"
test "$(readlink "$app/current")" = "releases/$version"
test "$("$cli" version)" = "$version"
cmp prompts/SYSTEM.md "$app/current/share/prompts/SYSTEM.md"
cmp skills/pi-pets/SKILL.md "$app/current/share/skills/pi-pets/SKILL.md"
for dir in projects actions state; do touch "$app/$dir/keep"; done
if install_with "$app\nn\n"; then exit 1; fi
grep -F 'Launcher already exists' "$tmp/log"
if [[ ${PI_PETS_TEST_BINARY:-} != */pipets ]]; then exit 0; fi

"$cli" create action sample
test "$(node -p 'require(process.argv[1]).$schema' "$app/actions/sample/action.json")" = '../../current/share/action.schema.json'
printf '{"projects_dir":"%s"}\n' "$app/releases/workspaces" > "$app/settings.json"
if "$cli" projects > "$tmp/log" 2>&1; then exit 1; fi
grep -F 'Choose a dedicated projects directory outside pi-pets release assets' "$tmp/log"
rm "$app/settings.json"

name="pi-pets-linux-$(node -p 'process.arch').tar.gz"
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
grep -Fx 'Warning: CLI is current but the agent image could not be rebuilt. Retry: pipets containers build' "$tmp/log"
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
printf '#!/bin/sh\ncase "$*" in version) echo %s;; "containers status") test ! -f "$HOME/docker-offline" || exit 1; echo "new image matches";; *) exit 1;; esac\n' "$next" > "$tmp/pi-pets/pipets"
printf '{"version":"%s"}\n' "$next" > "$tmp/pi-pets/share/package.json"
chmod +x "$tmp/pi-pets/share/project-template/setup-project"
pack
metadata "$next"
"$cli" update > "$tmp/log" 2>&1
grep -F "Updated pi-pets: $version" "$tmp/log"
grep -F 'new image matches' "$tmp/log"
test "$("$cli" version)" = "$next"
test "$(readlink "$app/current")" = "releases/$next"
# Simulate interruption between directory publication and current activation, then a Docker failure.
ln -sfnT "releases/$version" "$app/current"
chmod -x "$app/releases/$next/share/project-template/setup-project"
touch "$HOME/docker-offline"
"$cli" update > "$tmp/log" 2>&1
grep -F "Updated pi-pets: $version" "$tmp/log"
grep -F "Retry: pipets containers build" "$tmp/log"
test "$("$cli" version)" = "$next"
test -x "$app/current/share/project-template/setup-project"
if PI_PETS_HOME="$app" "$app/releases/$version/pipets" update > "$tmp/log" 2>&1; then exit 1; fi
grep -F 'not the current managed release' "$tmp/log"
for dir in projects actions state; do test -f "$app/$dir/keep"; done
