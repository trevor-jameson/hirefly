#!/bin/zsh
# Schedule `pnpm discovery` with launchd (per-user LaunchAgent).
#   scripts/discovery-launchd.sh install [HH:MM ...]   default: 07:00 13:00
#   scripts/discovery-launchd.sh uninstall | status | run-now
# Runs through a login shell so pnpm, node and claude are on PATH. Runs missed while the Mac
# sleeps fire on wake. Output: data/logs/discovery.log
set -euo pipefail

LABEL=com.cjs.discovery
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$REPO/data/logs/discovery.log"
DOMAIN="gui/$(id -u)"

intervals() {
  for t in "$@"; do
    [[ $t =~ ^([01]?[0-9]|2[0-3]):([0-5][0-9])$ ]] || { echo "bad time: $t (want HH:MM)" >&2; exit 2; }
    printf '    <dict><key>Hour</key><integer>%d</integer><key>Minute</key><integer>%d</integer></dict>\n' \
      $((10#${match[1]})) $((10#${match[2]}))
  done
}

case "${1:-}" in
  install)
    shift
    (( $# )) || set -- 07:00 13:00
    mkdir -p "$(dirname "$LOG")" "$(dirname "$PLIST")"
    cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string><string>-lc</string>
    <string>cd '$REPO' &amp;&amp; pnpm --silent discovery</string>
  </array>
  <key>StartCalendarInterval</key>
  <array>
$(intervals "$@")
  </array>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
  <key>ProcessType</key><string>Background</string>
</dict>
</plist>
PLIST
    plutil -lint "$PLIST" >/dev/null
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "installed $LABEL at $*; log: $LOG"
    ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "removed $LABEL"
    ;;
  status)
    launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -E 'state|last exit|runs' || echo "not installed"
    ;;
  run-now)
    launchctl kickstart -p "$DOMAIN/$LABEL"
    ;;
  *)
    sed -n '2,7p' "$0"; exit 2 ;;
esac
