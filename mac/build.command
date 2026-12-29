#!/bin/zsh
# Builds the Mac app and puts it in Applications. Quit Fast Fleet first. Records are kept elsewhere, so they are not touched.
# Another place to put it can be given: mac/build.command <folder>
set -e
cd "$(dirname "$0")/.."
to="${1:-/Applications}"
[ -d node_modules ] || npm ci
if [ "$to" = /Applications ] && pgrep -qf '^/Applications/Fast Fleet.app/Contents/MacOS/'; then echo "Quit Fast Fleet first."; exit 1; fi

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
app="$work/Fast Fleet.app"; inside="$app/Contents"
mkdir -p "$inside/MacOS" "$inside/Resources/app" "$work/AppIcon.iconset"
sed "s/BUILD/$(git rev-list --count HEAD)/" mac/Info.plist > "$inside/Info.plist"
swift mac/icon.swift public/icon.svg "$work/AppIcon.iconset" & icon=$!
swiftc -O -parse-as-library -swift-version 5 mac/main.swift -o "$inside/MacOS/Fast Fleet"
wait $icon
iconutil -c icns "$work/AppIcon.iconset" -o "$inside/Resources/AppIcon.icns"

# Its own copy of Node, so an update or removal of the one on this Mac cannot stop it.
# Homebrew's Node needs files outside itself, so then the one in the app installed before is used again.
own=$(node -p 'fs.realpathSync(process.execPath)')
if otool -L "$own" | tail -n +2 | grep -qE '@rpath|/opt/homebrew|/usr/local'; then own="/Applications/Fast Fleet.app/Contents/Resources/node"; fi
[ -x "$own" ] || { echo "Install Node from nodejs.org first: the one here cannot be copied."; exit 1; }
cp "$own" "$inside/Resources/node"
cp -R server.ts package.json lib public "$inside/Resources/app/"
# Only what the app itself needs, without the test tools.
npm ls --omit=dev --all --parseable | sed "1d; s|^$PWD/||" | while read -r package; do
  mkdir -p "$inside/Resources/app/$(dirname "$package")"; cp -R "$package" "$inside/Resources/app/$package"
done
codesign --force --sign - "$inside/Resources/node" # drops nothing the app needs: it runs without a hardened runtime
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
"$inside/Resources/node" --version > /dev/null || { echo "The app's own Node does not start. Nothing was replaced."; exit 1; }
rm -rf "$to/Fast Fleet.app"
ditto "$app" "$to/Fast Fleet.app"
echo "Fast Fleet is in $to."
