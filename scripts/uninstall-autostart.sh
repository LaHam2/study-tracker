#!/bin/bash
# Stops and removes the LaunchAgents installed by install-autostart.sh.
for label in com.example.study-tracker com.example.study-tracker-tunnel; do
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  rm -f "$HOME/Library/LaunchAgents/$label.plist"
  echo "✓ $label removed"
done
