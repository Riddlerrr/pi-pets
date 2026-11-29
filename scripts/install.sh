#!/usr/bin/env bash
set -euo pipefail
umask 077

die() { echo "pi-stick installer: $*" >&2; exit 1; }
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) arch=x64 ;;
  Linux-aarch64) arch=arm64 ;;
  *) die "Supported platforms: Linux x86_64 and aarch64." ;;
esac

bin="$HOME/.local/bin"
launcher="$bin/pistick"
[[ ! -e $launcher && ! -L $launcher ]] || die "Launcher already exists: $launcher. Use pistick update for managed installs; move legacy installs aside manually."
default=${PI_STICK_HOME:-"$HOME/pi-stick"}
printf 'pi-stick app directory (projects, actions and state live here) [%s]: ' "$default" >&2
IFS= read -r app || die "No input received."
app=${app:-"$default"}
[[ $app == '~/'* ]] && app="$HOME/${app:2}"
[[ $app == /* ]] || die "Enter an absolute path or ~/path."
while [[ $app != / && $app == */ ]]; do app=${app%/}; done
[[ ! -L $app ]] || die "Choose a new directory: $app"
app=$(realpath -m -- "$app")
[[ ! -e $app && ! -L $app ]] || die "Choose a new directory: $app"
launcher_path=$(realpath -m -- "$launcher")
[[ $app != "$launcher_path" && $app != "$launcher_path/"* && $launcher_path != "$app/"* ]] ||
  die "App directory overlaps launcher path: $launcher"

asset="pi-stick-linux-$arch.tar.gz"
base=https://github.com/Riddlerrr/pi-stick/releases/latest/download
mkdir -p -- "$(dirname "$app")" "$bin"
tmp=$(mktemp -d -- "$(dirname "$app")/.pi-stick-install-XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
fetch() { curl -q --fail --location --silent --show-error --proto '=https' --proto-redir '=https' "$base/$1" -o "$tmp/$1"; }
fetch "$asset.sha256"
fetch "$asset"
read -r digest _ < "$tmp/$asset.sha256"
[[ $digest =~ ^[0-9a-f]{64}$ ]] || die 'Invalid release digest.'
(cd "$tmp" && printf '%s  %s\n' "$digest" "$asset" | sha256sum --check --status) || die 'Release digest mismatch.'
tar -xzf "$tmp/$asset" -C "$tmp" --no-same-owner pi-stick/pistick pi-stick/share
version=$("$tmp/pi-stick/pistick" version)
[[ $version =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || die 'Invalid release version.'
for name in Dockerfile .dockerignore package.json package-lock.json action.schema.json prompts/SYSTEM.md runtime/main.ts project-template/compose.yaml; do
  [[ -f $tmp/pi-stick/share/$name && ! -L $tmp/pi-stick/share/$name ]] || die "Missing release file: $name"
done
mkdir -- "$app"
mkdir -p -- "$app/releases" "$app/projects" "$app/actions" "$app/state/runs"
mv -T -- "$tmp/pi-stick" "$app/releases/$version"
ln -s -- "releases/$version" "$app/current"
( set -o noclobber; printf '#!/usr/bin/env bash\nexport PI_STICK_HOME=%q\nexec "$PI_STICK_HOME/current/pistick" "$@"\n' "$app" > "$launcher" )
chmod 755 "$launcher"
printf 'Installed %s. Add %s to PATH if needed.\n' "$launcher" "$bin"
if "$launcher" containers status; then exit 0; fi
while true; do
  printf 'Build the pi-stick agent Docker image and run pistick doctor? [Y/n] ' >&2
  IFS= read -r answer || die 'No input received. Image not built.'
  case ${answer,,} in
    ''|y|yes) "$launcher" containers build; "$launcher" doctor; break ;;
    n|no) printf 'To build and check later: %q containers build && %q doctor\n' "$launcher" "$launcher"; break ;;
    *) echo 'Expected yes or no.' >&2 ;;
  esac
done
