#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/projects.json"
# Chrome starts the host with the PATH of the login session, which does not include Homebrew.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
exec 2>> "$HOME/Library/Logs/devdash.log"

# Chrome frames each message with its length as a 4-byte integer in native byte order.
# dd reads exactly 4 bytes. head could read ahead and drop the start of the message.
length=$(dd bs=1 count=4 2> /dev/null | od -An -tu4 | tr -d ' ')
message=$(head -c "$length")

reply='{"ok":false}'
case "$(jq -r '.action' <<< "$message")" in
  save)
    jq '.payload' <<< "$message" > "$DIR/.projects.json.tmp" && mv "$DIR/.projects.json.tmp" "$CONFIG" && reply='{"ok":true}' \
      && launchctl kickstart "gui/$(id -u)/dev.devdash.fetch"
    ;;
  fetch)
    launchctl kickstart "gui/$(id -u)/dev.devdash.fetch" && reply='{"ok":true}'
    ;;
esac

# Chrome native messaging frames each reply with its length as a 4-byte little-endian integer.
printf "$(printf '\\x%02x\\x00\\x00\\x00' "${#reply}")%s" "$reply"
