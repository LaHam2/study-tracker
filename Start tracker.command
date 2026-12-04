#!/bin/bash
# Double-click to start the study tracker (macOS). Opens the browser once the server answers.
cd "$(dirname "$0")" || exit 1

# Finder starts .command files with a minimal PATH: add the usual Node locations.
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$PATH"
if [ -s "$HOME/.nvm/nvm.sh" ] && ! command -v node >/dev/null 2>&1; then . "$HOME/.nvm/nvm.sh"; fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js est introuvable. Installe Node 22.13 ou plus récent : https://nodejs.org (ou : brew install node)"
  read -n 1 -s -r -p "Appuie sur une touche pour fermer…"; exit 1
fi
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?0:1)'; then
  echo "Node $(node -v) est trop ancien : il faut la version 22.13 ou plus récente (https://nodejs.org)."
  read -n 1 -s -r -p "Appuie sur une touche pour fermer…"; exit 1
fi

PORT=$(node -e 'try{console.log(JSON.parse(require("fs").readFileSync("config.json","utf8")).port||4319)}catch{console.log(4319)}')
URL="http://127.0.0.1:$PORT"
# With the Mac app installed (local lock on), open the app instead of the browser.
show() { if [ -f data/secrets/app-token.sha256 ] && open -b com.example.study-tracker.app 2>/dev/null; then :; else open "$URL"; fi; }

if curl -fsS "$URL/api/ping" 2>/dev/null | grep -q study-tracker; then
  echo "Le tracker tourne déjà : $URL"
  show; exit 0
fi

if [ ! -d node_modules/preact ] || [ ! -d node_modules/htm ] || [ ! -d node_modules/pdfjs-dist ]; then
  echo "Première utilisation : installation des dépendances…"
  npm install --no-audit --no-fund || { read -n 1 -s -r -p "npm install a échoué. Appuie sur une touche…"; exit 1; }
fi

node server.js &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT INT TERM
for _ in $(seq 1 40); do
  if curl -fsS "$URL/api/ping" >/dev/null 2>&1; then show; break; fi
  sleep 0.25
done
echo "Le tracker tourne sur $URL — ferme cette fenêtre (ou Ctrl+C) pour l’arrêter."
wait $SERVER
