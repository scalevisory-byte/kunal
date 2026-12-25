#!/usr/bin/env bash
#
# Build an UPDATE for an HRMS that is already installed on the BNF server.
# Not the whole thing - no node.exe, no node_modules, no database. Just the
# parts that changed, which UPDATE.ps1 swaps in and can roll back.
#
#   ./deploy/make-update.sh                 -> dist/BNFHRMS-update.zip  (screens only)
#   ./deploy/make-update.sh --server        -> screens + backend/src + shared
#   add --client                            -> HRMS-update-v<ver>.zip for a
#                                              client: the same app, without
#                                              BOOKNFLY's tunnel/domain/eSSL jobs
#
# Why this exists rather than a line in a document: the dashboard is built
# into frontend/dist and then COPIED into backend/public, and forgetting the
# copy is silent - backend/public already exists from a previous build, so
# every check passes and a bundle ships last week's screens. That happened,
# and the only symptom was Dinesh saying "i think this is old version". The
# freshness check below is the thing that cannot be forgotten.
#
set -euo pipefail

WITH_SERVER=false
CLIENT=false
for a in "$@"; do
  case "$a" in
    --server) WITH_SERVER=true ;;
    --client) CLIENT=true ;;
    *) echo "unknown option: $a (--server, --client)"; exit 2 ;;
  esac
done
if [ "$CLIENT" = true ]; then TOP="HRMS-update"; else TOP="BNFHRMS-update"; fi

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"   # ...../salary-app
OUT="$HERE/dist"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

say() { printf '\n== %s\n' "$1"; }

say "Building the dashboard"
npm --prefix "$HERE/frontend" run build >/dev/null
test -f "$HERE/frontend/dist/index.html" || { echo "the build produced no dist/index.html"; exit 1; }

rm -rf "$HERE/backend/public"
mkdir -p "$HERE/backend/public"
cp -r "$HERE/frontend/dist/." "$HERE/backend/public/"
test -f "$HERE/backend/public/index.html" || { echo "nothing was copied into backend/public"; exit 1; }

# Prove the copy is newer than every source file it was built from.
newest_src="$(find "$HERE/frontend/src" "$HERE/shared" -type f -newer "$HERE/backend/public/index.html" -print -quit)"
if [ -n "$newest_src" ]; then
  echo "backend/public is older than $newest_src - the build did not take"; exit 1
fi

say "Staging the update"
U="$WORK/$TOP"
mkdir -p "$U"
cp -r "$HERE/backend/public" "$U/public-new"
cp "$HERE/deploy/windows-local/UPDATE.ps1" "$U/"
# Which install this zip is for (v2.81.2). The BNF server carries BOTH the
# BOOKNFLY HRMS (task BNFHRMS) and Arrohan's (task HRMS), and UPDATE.ps1 used
# to stop and ask every time. The zip already knows which one it was built
# for, so it says so; -TaskName still wins.
if [ "$CLIENT" = true ]; then printf 'HRMS\r\n' > "$U/FOR-TASK.txt"; else printf 'BNFHRMS\r\n' > "$U/FOR-TASK.txt"; fi
# The one-off jobs ride along so they are to hand on the server when they are
# wanted, rather than being hunted for in a zip from three months ago. None
# of them runs by itself: UPDATE.ps1 is the only thing anybody is told to
# double-click.
cp "$HERE/deploy/windows-local/RETIRE-KEY.ps1" "$U/"
if [ "$CLIENT" = false ]; then
cp "$HERE/deploy/windows-local/ESSL-CHECK.ps1" "$U/"
cp "$HERE/deploy/windows-local/ESSL-PULL.ps1" "$U/"
# The address the HRMS answers on (v2.57.55, hrms.booknfly.travel). Adds the
# hostname and sets PUBLIC_URL in .env; never removes the old one.
cp "$HERE/deploy/windows-local/GO-LIVE.ps1" "$U/"
cp "$HERE/deploy/windows-local/TUNNEL.ps1" "$U/"
fi

if [ "$WITH_SERVER" = true ]; then
  cp -r "$HERE/backend/src" "$U/src-new"
  cp -r "$HERE/shared"      "$U/shared-new"
  # Never ship the installed app's settings or its database over the top.
  rm -f "$U/src-new/.env"
  say "Including backend/src and shared"
  # PACKAGES THE NEW CODE NEEDS (v2.57.0). An update has never run npm on
  # the server, so a package added here would simply be missing there. The
  # ones listed below - and everything they depend on - ride along in
  # modules-new, and UPDATE.ps1 MERGES them into node_modules (it never
  # replaces the folder). The server only imports them lazily, so a missing
  # one breaks that one feature with a sentence, never the whole app.
  NEEDS="@anthropic-ai/sdk"
  MODS=$(cd "$HERE/backend" && node -e '
    const fs = require("fs"), path = require("path");
    const seen = new Set();
    const walk = (n) => {
      if (seen.has(n)) return;
      const p = path.join("node_modules", n, "package.json");
      if (!fs.existsSync(p)) return;
      seen.add(n);
      for (const d of Object.keys(JSON.parse(fs.readFileSync(p)).dependencies || {})) walk(d);
    };
    process.argv.slice(1).forEach(walk);
    console.log([...seen].join(" "));
  ' $NEEDS)
  for m in $MODS; do
    mkdir -p "$U/modules-new/$(dirname "$m")"
    cp -r "$HERE/backend/node_modules/$m" "$U/modules-new/$m"
  done
  say "Including packages: $MODS"
else
  say "Screens only - no server file changes in this update"
fi

say "Zipping"
mkdir -p "$OUT"
# The version goes IN THE FILE NAME.
#
# Seven of these went out in one day, every one called
# BNFHRMS-update.zip, so Downloads fills with "(1)", "(2)", "(3)" and the
# one that gets extracted is whichever came to hand. An afternoon was lost
# to a bug that had been fixed hours earlier. Same lesson as the
# SalarySheet (2).html copies, and the same fix: put the version where it
# can be read without opening anything.
VER="$(sed -n "s/.*VERSION = '\([^']*\)'.*/\1/p" "$HERE/shared/version.js" | head -1)"
if [ "$CLIENT" = true ]; then
  ZIP="$OUT/HRMS-update-v${VER:-unknown}.zip"
else
  ZIP="$OUT/BNFHRMS-update-v${VER:-unknown}.zip"
fi
rm -f "$OUT/BNFHRMS-update.zip" "$ZIP"
(cd "$WORK" && zip -q -r "$ZIP" "$TOP")

printf '\n%s\n' "Done:  $ZIP  ($(du -h "$ZIP" | cut -f1))"
printf '%s\n' "Built: $(date -u -r "$HERE/backend/public/index.html" '+%d %b %Y %H:%M UTC')"
printf '%s\n' "On the PC: extract it anywhere and run UPDATE.ps1 - it finds the install"
printf '%s\n' "from its scheduled task, copies the database, keeps a rollback copy, and restarts."
