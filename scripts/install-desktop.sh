#!/usr/bin/env bash
# Adds "Dashboard" to the app menu. With --autostart it also starts at login.
# Undo: rm ~/.local/share/applications/seoul-dashboard.desktop ~/.config/autostart/seoul-dashboard.desktop
set -euo pipefail
DIR="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
chmod +x "$DIR/scripts/run.sh"

entry() {
  cat <<DESKTOP
[Desktop Entry]
Type=Application
Name=Dashboard
Comment=Seoul weather, markets, world news and a daily nature photo
Exec="$DIR/scripts/run.sh"
Icon=$DIR/assets/icon.png
Terminal=false
Categories=Utility;
StartupWMClass=seoul-dashboard
X-GNOME-Autostart-Delay=8
DESKTOP
}

mkdir -p "$HOME/.local/share/applications"
entry > "$HOME/.local/share/applications/seoul-dashboard.desktop"
echo "Installed app-menu launcher: ~/.local/share/applications/seoul-dashboard.desktop"

if [[ "${1:-}" == "--autostart" ]]; then
  mkdir -p "$HOME/.config/autostart"
  entry > "$HOME/.config/autostart/seoul-dashboard.desktop"
  echo "Enabled start at login: ~/.config/autostart/seoul-dashboard.desktop"
fi
update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true

# Ubuntu 23.10+: Electron's sandbox needs an AppArmor profile to start from the menu/login.
if [[ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" == "1" && ! -f /etc/apparmor.d/seoul-dashboard ]]; then
  echo
  echo "⚠  This system restricts user namespaces (Ubuntu 23.10+). Run this once so the"
  echo "   dashboard can start from the app menu and at login (asks for your password):"
  echo "     $DIR/scripts/enable-sandbox.sh"
fi
