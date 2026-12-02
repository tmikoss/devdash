#!/usr/bin/env bash
set -euo pipefail

TARGET="${DEVDASH_DIR:-$HOME/devdash}"

bash scripts/build.sh
mkdir -p "$TARGET"

for item in "$TARGET"/* "$TARGET"/.[!.]*; do
  [ -e "$item" ] || continue
  case "$(basename "$item")" in
    projects.json | data) ;;
    *) rm -rf "$item" ;;
  esac
done

for item in dist/*; do
  case "$(basename "$item")" in
    projects.json | data) ;;
    *) cp -R "$item" "$TARGET/" ;;
  esac
done

if [ ! -f "$TARGET/projects.json" ]; then
  if [ -f projects.json ]; then
    cp projects.json "$TARGET/projects.json"
  else
    cp projects.example.json "$TARGET/projects.json"
  fi
  echo "Created $TARGET/projects.json"
fi

echo "Deployed to $TARGET. Reload the extension in chrome://extensions if the manifest or background.js changed."
