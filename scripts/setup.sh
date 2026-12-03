#!/usr/bin/env bash
set -euo pipefail

TARGET="${DEVDASH_DIR:-$HOME/devdash}"
EXTENSION_ID="pkklalleenmlaglomnfnmehhcpchfnon"
AGENT_LABEL="dev.devdash.fetch"
HOST_NAME="dev.devdash.config"
AGENT="$HOME/Library/LaunchAgents/$AGENT_LABEL.plist"
HOSTS_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
LOG="$HOME/Library/Logs/devdash.log"
LOG_SIZE_KB="${DEVDASH_LOG_SIZE_KB:-1024}"
LOG_COUNT="${DEVDASH_LOG_COUNT:-5}"
NEWSYSLOG_CONF="/etc/newsyslog.d/devdash.conf"

if [ ! -x "$TARGET/fetch.sh" ]; then
  echo "$TARGET/fetch.sh is missing. Run npm run deploy first." >&2
  exit 1
fi

mkdir -p "$(dirname "$AGENT")" "$HOSTS_DIR" "$(dirname "$LOG")"

cat > "$AGENT" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$AGENT_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$TARGET/fetch.sh</string>
  </array>
  <key>StartInterval</key>
  <integer>120</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$LOG</string>
  <key>StandardErrorPath</key>
  <string>$LOG</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$AGENT_LABEL" 2> /dev/null || true
launchctl bootstrap "gui/$(id -u)" "$AGENT"
echo "Loaded launchd agent $AGENT_LABEL. Log: $LOG"

cat > "$HOSTS_DIR/$HOST_NAME.json" <<EOF
{
  "name": "$HOST_NAME",
  "description": "Saves the devdash config from the options page.",
  "path": "$TARGET/config-host.sh",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXTENSION_ID/"]
}
EOF
echo "Registered native messaging host $HOST_NAME"

sudo tee "$NEWSYSLOG_CONF" > /dev/null <<EOF
$LOG $(id -un):$(id -gn) 644 $LOG_COUNT $LOG_SIZE_KB * NJ
EOF
echo "Wrote log rotation config $NEWSYSLOG_CONF"
