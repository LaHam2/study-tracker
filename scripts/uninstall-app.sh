#!/bin/bash
# Removes the Mac app and turns the local lock off (the tracker opens again in any browser on this Mac).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
osascript -e 'tell application id "com.example.study-tracker.app" to quit' >/dev/null 2>&1
rm -f "$ROOT/data/secrets/app-token.sha256"
security delete-generic-password -s com.example.study-tracker -a app-token >/dev/null 2>&1
rm -rf "/Applications/Study Tracker.app" "$HOME/Applications/Study Tracker.app"
echo "✓ App retirée, verrou local désactivé."
