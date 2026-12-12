#!/usr/bin/env bash
# One-time setup for Ubuntu 23.10+ (needs sudo).
#
# Ubuntu blocks unprivileged user namespaces unless an app has an AppArmor profile that
# allows them. Chromium/Electron needs them for its sandbox, so without this profile the
# dashboard aborts when launched from the app menu or at login. This installs the same
# kind of profile Ubuntu ships for Chrome, VS Code and Slack (/etc/apparmor.d/code):
# it does not restrict the app, it only names it and allows `userns`.
#
# Undo: sudo rm /etc/apparmor.d/seoul-dashboard && sudo systemctl reload apparmor
set -euo pipefail
DIR="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
BIN="$DIR/node_modules/electron/dist/electron"
[[ -x "$BIN" ]] || { echo "Electron not found at $BIN — run npm install first"; exit 1; }

PROFILE="$(cat <<APPARMOR
# Seoul dashboard (Electron) — allows the Chromium sandbox to use user namespaces.
abi <abi/4.0>,
include <tunables/global>

profile seoul-dashboard "$BIN" flags=(unconfined) {
  userns,

  include if exists <local/seoul-dashboard>
}
APPARMOR
)"

if [[ "${1:-}" == "--print" ]]; then echo "$PROFILE"; exit 0; fi

echo "$PROFILE" | sudo tee /etc/apparmor.d/seoul-dashboard > /dev/null
sudo apparmor_parser -r /etc/apparmor.d/seoul-dashboard
echo "Installed /etc/apparmor.d/seoul-dashboard — the dashboard can now start from the app menu and at login."
