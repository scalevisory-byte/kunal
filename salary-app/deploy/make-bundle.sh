#!/usr/bin/env bash
#
# Build the Windows bundle: one folder that runs on the BNF server with NOTHING
# downloaded there - no GitHub, no npm, no internet.
#
# Dinesh asked for it this way ("github pe kuch nahi chahiye, Arrohan aur TAJ
# wala jaisa"), which also means the server never reaches out for anything.
#
#   ./deploy/make-bundle.sh            -> dist/BNFHRMS.zip            (BOOKNFLY's own)
#   ./deploy/make-bundle.sh --client   -> dist/HRMS-setup-v<ver>.zip  (any other client)
#   ./deploy/make-bundle.sh --client --domain
#                                      -> dist/HRMS-setup-v<ver>-domain.zip  (also carries
#                                         cloudflared.exe, for DOMAIN.ps1 to put it on a web address)
#
# The two differ only in EDITION.txt, which the Windows scripts read for the
# service name, the port, whether there is a public address, and whether other
# PCs in the office should reach it. The client copy ships no BOOKNFLY tunnel,
# domain or eSSL scripts, and a README with nobody's name in it.
#
# Three things in here are easy to forget and silently fatal, which is why
# this is a script and not a list of steps in a document:
#
#   1. better-sqlite3 is NATIVE. `npm install` on this Linux machine builds a
#      Linux .node, which on Windows fails to load. The Windows prebuilt
#      binary has to be swapped in by hand.
#   2. The ABI has to match the Node that will RUN it. Node 22 is ABI 127.
#      Ship Node 24 and the same binary will not load.
#   3. node.exe is bundled so the server's own Node is never touched. the BNF server
#      runs ZynTask on its Node, and the first install attempt failed exactly
#      because npm found the server's Node 24 on PATH.
#
set -euo pipefail

EDITION="bnf"
DOMAIN="no"
for a in "$@"; do
  case "$a" in
    --client) EDITION="client" ;;
    --domain) DOMAIN="yes" ;;
    *) echo "unknown option: $a (only --client, --domain)"; exit 2 ;;
  esac
done
if [ "$DOMAIN" = "yes" ] && [ "$EDITION" != "client" ]; then
  echo "--domain is for a client copy (BOOKNFLY's own uses TUNNEL.ps1)"; exit 2
fi

NODE_VER="v22.13.1"      # ABI 127, which is what the prebuilt binary below is for
NODE_ABI="127"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"   # ...../salary-app
OUT="$HERE/dist"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

say() { printf '\n== %s\n' "$1"; }

say "Building the dashboard"
#
# `vite build` writes frontend/dist. Copying that into backend/public is a
# SEPARATE step, and leaving it out is silent: backend/public already exists
# from some earlier build, so a test for index.html passes and the bundle
# ships whatever was there last time. That happened - a bundle went to the
# server carrying a dashboard eight days older than the source, and the only
# symptom was Dinesh saying "i think this is old version".
#
# So: build, wipe public, copy, and then prove the copy is NEWER than the
# newest source file. A stale public can never ride along again.
npm --prefix "$HERE/frontend" run build >/dev/null
test -f "$HERE/frontend/dist/index.html" || { echo "the build produced no dist/index.html"; exit 1; }

rm -rf "$HERE/backend/public"
mkdir -p "$HERE/backend/public"
cp -r "$HERE/frontend/dist/." "$HERE/backend/public/"
test -f "$HERE/backend/public/index.html" || { echo "nothing was copied into backend/public"; exit 1; }

newest_src="$(find "$HERE/frontend/src" "$HERE/shared" -type f -newer "$HERE/backend/public/index.html" -print -quit)"
if [ -n "$newest_src" ]; then
  echo "backend/public is older than $newest_src - the build did not take"; exit 1
fi

VER="$(node -p "require('fs').readFileSync('$HERE/shared/version.js','utf8').match(/VERSION\\s*=\\s*'([^']+)'/)[1]")"
if [ "$EDITION" = "client" ]; then TOP="HRMS"; ZIP="HRMS-setup-v${VER}.zip"; [ "$DOMAIN" = "yes" ] && ZIP="HRMS-setup-v${VER}-domain.zip"; else TOP="BNFHRMS"; ZIP="BNFHRMS.zip"; fi

say "Staging the app"
B="$WORK/$TOP"
mkdir -p "$B/app" "$B/node"
cp -r "$HERE/backend" "$B/app/backend"
cp -r "$HERE/shared"  "$B/app/shared"
rm -rf "$B/app/backend/node_modules" "$B/app/backend/test" "$B/app/backend/.env" "$B/app/backend/Dockerfile"
# The development database, uploaded documents, photos and backups live in
# backend/data. None of it is anybody's to ship - least of all to a client.
rm -rf "$B/app/backend/data"
find "$B/app" \( -name 'salary.db*' -o -name 'seed.json' -o -name '*.pem' \) -exec rm -f {} + 2>/dev/null || true

say "Installing the packages it will actually run with"
(cd "$B/app/backend" && npm install --omit=dev --no-audit --no-fund >/dev/null)

say "Swapping better-sqlite3 for the Windows binary"
SQLITE_VER="$(node -p "require('$B/app/backend/node_modules/better-sqlite3/package.json').version")"
URL="https://github.com/WiseLibs/better-sqlite3/releases/download/v${SQLITE_VER}/better-sqlite3-v${SQLITE_VER}-node-v${NODE_ABI}-win32-x64.tar.gz"
curl -fsSL -o "$WORK/sqlite-win.tar.gz" "$URL"
tar xzf "$WORK/sqlite-win.tar.gz" -C "$WORK"
cp "$WORK/build/Release/better_sqlite3.node" \
   "$B/app/backend/node_modules/better-sqlite3/build/Release/better_sqlite3.node"
# Only needed to COMPILE; a few MB of C++ nobody on that server will build.
rm -rf "$B/app/backend/node_modules/better-sqlite3/deps" \
       "$B/app/backend/node_modules/better-sqlite3/src"
file "$B/app/backend/node_modules/better-sqlite3/build/Release/better_sqlite3.node" | grep -q "MS Windows" \
  || { echo "that is not a Windows binary"; exit 1; }

say "Fetching node.exe ${NODE_VER}"
curl -fsSL -o "$WORK/node.zip" "https://nodejs.org/dist/${NODE_VER}/node-${NODE_VER}-win-x64.zip"
(cd "$WORK" && unzip -q node.zip)
cp "$WORK/node-${NODE_VER}-win-x64/node.exe" "$B/node/node.exe"
file "$B/node/node.exe" | grep -q "MS Windows" || { echo "that is not a Windows node.exe"; exit 1; }

say "Scripts and the guide"
if [ "$EDITION" = "client" ]; then
  for f in INSTALL START STOP UPDATE RETIRE-KEY; do cp "$HERE/deploy/windows-local/$f.ps1" "$B/"; done
  cp "$HERE/deploy/client/DOMAIN.ps1" "$B/"
  cp "$HERE/deploy/client/README.txt" "$B/README.txt"
  if [ "$DOMAIN" = "yes" ]; then
    # cloudflared, so DOMAIN.ps1 needs nothing downloaded on the client's PC.
    mkdir -p "$B/tunnel"
    curl -fsSL -o "$B/tunnel/cloudflared.exe" \
      "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
    file "$B/tunnel/cloudflared.exe" | grep -q "MS Windows" || { echo "that is not a Windows cloudflared.exe"; exit 1; }
  fi
  printf 'Name=HRMS\r\nTaskName=HRMS\r\nPublicUrl=\r\nPort=3002\r\nLan=yes\r\n' > "$B/EDITION.txt"
  if grep -rli 'booknfly' "$B"/*.txt >/dev/null 2>&1; then echo "the client README names BOOKNFLY"; exit 1; fi
else
  cp "$HERE/deploy/windows-local/"*.ps1 "$HERE/deploy/windows-local/PADHO.txt" "$B/"
  printf 'Name=BOOKNFLY HRMS\r\nTaskName=BNFHRMS\r\nPublicUrl=https://hrms.booknfly.travel\r\nPort=3002\r\nLan=no\r\n' > "$B/EDITION.txt"
fi
test ! -e "$B/app/backend/data" || { echo "backend/data would have shipped"; exit 1; }

say "Zipping"
mkdir -p "$OUT"
rm -f "$OUT/$ZIP"
(cd "$WORK" && zip -q -r "$OUT/$ZIP" "$TOP")

printf '\n%s\n' "Done:  $OUT/$ZIP  ($(du -h "$OUT/$ZIP" | cut -f1))"
if [ "$EDITION" = "client" ]; then
  printf '%s\n' "Copy it to the client's PC, extract it (e.g. C:\\HRMS), run INSTALL.ps1 as administrator."
else
  printf '%s\n' "Copy it to the server, extract into E:\\BNFHR, run INSTALL.ps1."
fi
