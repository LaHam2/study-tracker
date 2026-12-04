#!/bin/bash
# Installs two LaunchAgents so the tracker and its Cloudflare tunnel start at login and restart if they stop.
# Undo with: scripts/uninstall-autostart.sh
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node)"
CLOUDFLARED="$(command -v cloudflared || true)"
AGENTS="$HOME/Library/LaunchAgents"
mkdir -p "$AGENTS" "$APP_DIR/data/logs"

write_agent() { # label program args...
  local label="$1"; shift
  local plist="$AGENTS/$label.plist"
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    echo '<plist version="1.0"><dict>'
    echo "  <key>Label</key><string>$label</string>"
    echo '  <key>ProgramArguments</key><array>'
    for a in "$@"; do echo "    <string>$a</string>"; done
    echo '  </array>'
    echo "  <key>WorkingDirectory</key><string>$APP_DIR</string>"
    echo '  <key>RunAtLoad</key><true/>'
    echo '  <key>KeepAlive</key><true/>'
    echo '  <key>ThrottleInterval</key><integer>10</integer>'
    echo "  <key>StandardOutPath</key><string>$APP_DIR/data/logs/$label.log</string>"
    echo "  <key>StandardErrorPath</key><string>$APP_DIR/data/logs/$label.log</string>"
    echo '</dict></plist>'
  } > "$plist"
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$plist"
  echo "✓ $label"
}

write_agent com.example.study-tracker "$NODE" "$APP_DIR/server.js"
if [ -n "$CLOUDFLARED" ] && [ -f "$HOME/.cloudflared/config.yml" ]; then
  write_agent com.example.study-tracker-tunnel "$CLOUDFLARED" tunnel --no-autoupdate run study-tracker
fi
