#!/bin/zsh
# Double-click to start the new Fast Fleet app. Keep this window open while using it.
cd "$(dirname "$0")" || exit 1
[ -d node_modules ] || npm ci || exit 1
(sleep 3; open "http://localhost:${PORT:-4320}") &
# Lets the first visitor on this Mac create the owner login. Never set this on a hosted copy.
export FAST_FLEET_SETUP=1
exec node server.ts
