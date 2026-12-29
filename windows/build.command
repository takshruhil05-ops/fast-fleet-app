#!/bin/zsh
# Makes the zip for Windows: Fast Fleet.exe, with a Node for Windows beside it. No records go in. Needs Go. windows/build.command <node-win-x64.zip> <zip to make>
set -e
cd "$(dirname "$0")/.."
node_zip="${1:?Give the Node for Windows zip from nodejs.org}"; to="${2:?Say which zip to make}"
[ ! -e "$to" ] || { echo "$to is already there."; exit 1; }
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
top="$work/Fast Fleet"; files="$top/files"
mkdir -p "$files/app"
inside=$(basename "$node_zip" .zip)
unzip -qoj "$node_zip" "$inside/node.exe" "$inside/LICENSE" -d "$files" < /dev/null
cp -R windows/app "$work/exe"; mkdir "$work/icon"
swift mac/icon.swift public/icon.svg "$work/icon"
(cd "$work/exe" && go run github.com/tc-hib/go-winres@v0.3.3 simply --arch amd64 --manifest gui --icon "$work/icon/icon_256x256.png" --file-description "Fast Fleet" --product-name "Fast Fleet" \
  && GOOS=windows GOARCH=amd64 go vet . && GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-H windowsgui" -o "$top/Fast Fleet.exe" .)
cp -R server.ts restore.ts package.json lib public "$files/app/"
npm ls --omit=dev --all --parseable | sed "1d; s|^$PWD/||" | while read -r package; do
  mkdir -p "$files/app/$(dirname "$package")"; cp -R "$package" "$files/app/$package"
done
for script in windows/*.cmd; do sed $'s/$/\r/' "$script" > "$top/$(basename "$script")"; done # Windows wants its own line ends
find "$top" -name .DS_Store -delete
(cd "$work" && zip -qrX made.zip "Fast Fleet")
mv "$work/made.zip" "$to"
echo "Made $to"
