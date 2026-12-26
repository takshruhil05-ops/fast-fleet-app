#!/bin/zsh
# Double-click to open Fast Fleet. The first time, this puts the Mac app in Applications.
cd "$(dirname "$0")" || exit 1
[ -d "/Applications/Fast Fleet.app" ] || mac/build.command || exit 1
open "/Applications/Fast Fleet.app"
