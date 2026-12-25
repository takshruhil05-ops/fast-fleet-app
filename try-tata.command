#!/bin/zsh
# Double-click to try the Tata screens with made-up trucks. It does not touch your real records or the real Tata.
cd "$(dirname "$0")" || exit 1
[ -d node_modules ] || npm ci || exit 1
(sleep 4; open "http://localhost:4330") &
exec node test/try-tata.ts
