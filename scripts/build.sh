#!/usr/bin/env bash
set -euo pipefail

rm -rf dist
tsc -p tsconfig.build.json
cp static/manifest.json static/newtab.html static/newtab.css static/options.html static/options.css static/icon.png static/fetch.sh static/config-host.sh dist/
if [ -f projects.json ]; then
  cp projects.json dist/
fi
mkdir dist/fonts
for weight in Regular Medium SemiBold; do
  cp "node_modules/@ibm/plex-sans/fonts/complete/woff2/IBMPlexSans-$weight.woff2" dist/fonts/
  cp "node_modules/@ibm/plex-mono/fonts/complete/woff2/IBMPlexMono-$weight.woff2" dist/fonts/
done
