#!/bin/sh
# Re-renders the mockup PNGs in parallel with Microsoft Edge (Git Bash on Windows).
cd "$(dirname "$0")"; D=$(pwd -W); T=$(mktemp -d)
for s in lobby:1600,1000 game4:1600,1000 game6:1600,1000 phone2:520,1000 phone6:520,1000 phonechat:520,1000; do
 n=${s%%:*}; "/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless --disable-gpu --hide-scrollbars --user-data-dir="$(cygpath -w "$T")\\$n" --window-size=${s##*:} --virtual-time-budget=4000 --screenshot="$D/$n.png" "file:///$D/index.html?screen=$n" 2>/dev/null &
done
wait
