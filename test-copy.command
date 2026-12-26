#!/bin/zsh
# Double-click to open a test copy of Fast Fleet, for checking trips. It keeps its own records, apart from the real ones, and never asks Tata.
cd "$(dirname "$0")" || exit 1
[ -d node_modules ] || npm ci || exit 1
# Not "localhost": the browser would mix up this login with the real app's.
(sleep 3; open "http://127.0.0.1:4321") &
export FAST_FLEET_SETUP=1 FAST_FLEET_TEST_COPY=1 PORT=4321 FAST_FLEET_DATA="$PWD/data/test-copy"
exec node server.ts
