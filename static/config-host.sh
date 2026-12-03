#!/bin/bash
DIR="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$DIR/projects.json"
# Chrome starts the host with the PATH of the login session, which does not include Homebrew.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

stamp() {
  local line
  while IFS= read -r line; do
    echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $line"
  done
}

main() {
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
}

# Chrome reads the reply on stdout, so only stderr goes through the pipe to stamp.
{ main 2>&1 1>&3 3>&- | stamp >> "$HOME/Library/Logs/devdash.log"; } 3>&1
