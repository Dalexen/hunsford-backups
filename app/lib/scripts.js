'use strict';
// ============================================================================
// scripts.js — the Terminal scripts for Macs, served at /mac/setup.sh and
// /mac/remove.sh. They hold no secrets (the person types their own user
// name and password), so anyone on the home network may fetch them.
//
// setup.sh, run with:  curl -fsSL http://backups.local:8093/mac/setup.sh | bash
//   1. asks for the person's user name and password (from the keyboard,
//      even though the script itself arrives through the pipe);
//   2. registers the Mac with Backups (name, model, macOS version, hardware
//      UUID) and gets back the person's backup login and a key for the helper;
//   3. installs the helper (below) as a LaunchAgent that runs every two minutes;
//   4. with the person's OK, adds the Time Machine disk and turns automatic
//      backups on (sudo tmutil setdestination / enable). If macOS refuses
//      (Terminal without Full Disk Access), it opens Time Machine settings
//      and says what to pick instead.
// The helper sends `tmutil status` and `tmutil destinationinfo` to Backups,
// and runs "back up now" / "stop" when asked from the Backups pages. If the
// Mac was removed from Backups, it removes itself.
// remove.sh takes the helper off the Mac, and, if asked, the disk from Time
// Machine. Backups already made stay on the server.
// ============================================================================
const config = require('./config');

const LABEL = 'local.home-backups.helper';
const FOLDER = 'Home Backups';           // in ~/Library/Application Support

// Single-quote a value for bash.
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

function common() {
  return `APP=${q(config.APP_NAME)}
SERVER=${q(`http://${config.HOST_NAME}.local:${config.WEB_PORT}`)}
SMBHOST=${q(`${config.HOST_NAME}.local`)}
SHARE='TimeMachine'
DIR="$HOME/Library/Application Support/${FOLDER}"
LABEL='${LABEL}'
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
TTY=/dev/tty
say() { printf '%s\\n' "$*"; }
ask() { local a; printf '%s' "$1" > $TTY; IFS= read -r a < $TTY; printf '%s' "$a"; }
`;
}

// The helper, installed as $DIR/helper.sh.
const HELPER = `#!/bin/bash
# ${config.APP_NAME} helper: tells ${config.APP_NAME} how Time Machine is doing on this Mac
# every two minutes, and starts or stops a backup when asked from its pages.
# Installed by setup.sh; remove it with remove.sh.
DIR="$HOME/Library/Application Support/${FOLDER}"
. "$DIR/config" 2>/dev/null || exit 0
AUTH="Authorization: Bearer $MAC_ID.$KEY"
ST=$(/usr/bin/tmutil status 2>&1)
DEST=$(/usr/bin/tmutil destinationinfo 2>&1)
OUT=$(/usr/bin/curl -sS -m 20 "$SERVER/api/mac/report" -H "$AUTH" --data-urlencode "status=$ST" --data-urlencode "dest=$DEST" --data-urlencode "helper=1") || exit 0
# Removed from ${config.APP_NAME}: take this helper off the Mac.
if printf '%s\\n' "$OUT" | grep -qx 'FORGET'; then
  rm -rf "$DIR" "$HOME/Library/LaunchAgents/${LABEL}.plist"
  /bin/launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null
  exit 0
fi
printf '%s\\n' "$OUT" | while read -r WORD ID ACTION; do
  [ "$WORD" = COMMAND ] || continue
  case "$ACTION" in
    backup) RES=$(/usr/bin/tmutil startbackup --auto 2>&1); CODE=$? ;;
    stop)   RES=$(/usr/bin/tmutil stopbackup 2>&1); CODE=$? ;;
    *) continue ;;
  esac
  /usr/bin/curl -sS -m 20 "$SERVER/api/mac/result" -H "$AUTH" --data-urlencode "id=$ID" --data-urlencode "code=$CODE" --data-urlencode "output=$RES" >/dev/null
done
`;

function setup() {
  return `#!/bin/bash
# =============================================================================
# Set up Time Machine on this Mac to back up to ${config.APP_NAME} on your home server.
# Run in Terminal:
#   curl -fsSL http://${config.HOST_NAME}.local:${config.WEB_PORT}/mac/setup.sh | bash
# =============================================================================
set -u
${common()}
[ "$(uname)" = Darwin ] || { say "This is for Macs."; exit 1; }
[ -r $TTY ] || { say "Run this in Terminal."; exit 1; }
NAME=$(scutil --get ComputerName 2>/dev/null || hostname -s)
MODEL=$(sysctl -n hw.model 2>/dev/null)
OSV=$(sw_vers -productVersion 2>/dev/null)
UUID=$(ioreg -rd1 -c IOPlatformExpertDevice | awk -F'"' '/IOPlatformUUID/{print $4}')
say ""
say "Back up this Mac ($NAME) to $APP"
say "-----------------------------------------------------------"
say "Sign in with your home account: the same user name and password as WebMail."
USERNAME=$(ask "User name: ")
printf 'Password: ' > $TTY; IFS= read -rs PASSWORD < $TTY; printf '\\n' > $TTY
# The password goes to curl through its input, never on a command line.
ANSWER=$(printf '%s' "$PASSWORD" | curl -sS -m 30 "$SERVER/api/mac/register" \\
  --data-urlencode "username=$USERNAME" --data-urlencode "password@-" \\
  --data-urlencode "name=$NAME" --data-urlencode "model=$MODEL" --data-urlencode "os=$OSV" --data-urlencode "hwuuid=$UUID") \\
  || { say "Couldn't reach $APP at $SERVER. Is this Mac on the home Wi-Fi?"; exit 1; }
unset PASSWORD
val() { printf '%s\\n' "$ANSWER" | sed -n "s/^$1=//p" | head -n 1; }
if [ -n "$(val ERROR)" ]; then say "$(val ERROR)"; exit 1; fi
MAC_ID=$(val MAC_ID); KEY=$(val KEY); SMBUSER=$(val SMBUSER); SMBPASS=$(val SMBPASS)
if [ -z "$MAC_ID" ] || [ -z "$KEY" ]; then say "$APP gave an unexpected answer. Try again later."; exit 1; fi

# The helper: reports to $APP every two minutes.
mkdir -p "$DIR" "$HOME/Library/LaunchAgents"
chmod 700 "$DIR"
( umask 077; printf "SERVER='%s'\\nMAC_ID='%s'\\nKEY='%s'\\n" "$SERVER" "$MAC_ID" "$KEY" > "$DIR/config" )
cat > "$DIR/helper.sh" <<'HELPER_END'
${HELPER}HELPER_END
chmod 700 "$DIR/helper.sh"
cat > "$PLIST" <<PLIST_END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$DIR/helper.sh</string></array>
  <key>StartInterval</key><integer>120</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>$DIR/helper.log</string>
</dict></plist>
PLIST_END
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null || launchctl load "$PLIST" 2>/dev/null
say ""
say "This Mac is now listed in $APP."
say ""
say "Your backup login (also on $APP's \\"Set up a Mac\\" page):"
say "  User name:        $SMBUSER"
say "  Backup password:  $SMBPASS"
say ""
if /usr/bin/tmutil destinationinfo 2>/dev/null | grep -q "@$SMBHOST/$SHARE"; then
  say "Time Machine already backs up to $APP. All done."
  exit 0
fi
ANS=$(ask "Add $APP as a Time Machine disk on this Mac now? You'll be asked for this Mac's password. [Y/n] ")
case "$ANS" in
  n*|N*) say "OK. To add it later: System Settings > General > Time Machine > Add Backup Disk > $APP." ;;
  *)
    if sudo /usr/bin/tmutil setdestination -a "smb://$SMBUSER:$SMBPASS@$SMBHOST/$SHARE" < $TTY; then
      sudo /usr/bin/tmutil enable < $TTY
      say "Done. Time Machine backs up to $APP every hour while this Mac is on the home Wi-Fi."
      say "The first backup takes a while. You can follow it in $APP or in System Settings > General > Time Machine."
    else
      say ""
      say "macOS didn't let Terminal change Time Machine (Terminal needs Full Disk Access for that)."
      say "Add it by hand instead (opening Time Machine settings now):"
      say "  Add Backup Disk (or the + button) > $APP > Set Up Disk, then sign in with the user name and backup password above."
      open "x-apple.systempreferences:com.apple.Time-Machine-Settings.extension" 2>/dev/null || open -b com.apple.systempreferences 2>/dev/null
    fi ;;
esac
unset SMBPASS
`;
}

function remove() {
  return `#!/bin/bash
# =============================================================================
# Take the ${config.APP_NAME} helper off this Mac (and, if you like, the backup disk
# from Time Machine). Backups already made stay on the server.
#   curl -fsSL http://${config.HOST_NAME}.local:${config.WEB_PORT}/mac/remove.sh | bash
# =============================================================================
set -u
${common()}
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
rm -rf "$DIR" "$PLIST"
say "The $APP helper is removed from this Mac."
ID=$(/usr/bin/tmutil destinationinfo 2>/dev/null | awk -v h="@$SMBHOST/" '/^URL/ && index($0, h) {f=1} f && /^ID/ {print $3; exit}')
if [ -n "$ID" ]; then
  ANS=$(ask "Also stop Time Machine backing up to $APP? [y/N] ")
  case "$ANS" in
    y*|Y*) sudo /usr/bin/tmutil removedestination "$ID" < $TTY && say "Done. Time Machine no longer backs up to $APP." ;;
    *) say "Time Machine still backs up to $APP." ;;
  esac
fi
`;
}

module.exports = { setup, remove, LABEL };
