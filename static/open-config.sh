#!/bin/bash
CONFIG="$(cd "$(dirname "$0")" && pwd)/projects.json"

if /usr/bin/open -t "$CONFIG" > /dev/null; then
  reply='{"ok":true}'
else
  reply='{"ok":false}'
fi

# Chrome native messaging frames each reply with its length as a 4-byte little-endian integer.
printf "$(printf '\\x%02x\\x00\\x00\\x00' "${#reply}")%s" "$reply"
