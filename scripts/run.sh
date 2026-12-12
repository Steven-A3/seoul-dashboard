#!/usr/bin/env bash
# Start the dashboard (fullscreen). Extra args are passed through, e.g. --windowed
# Calls the Electron binary directly so it works at login, where nvm's `node` isn't on PATH.
cd "$(dirname "$(readlink -f "$0")")/.." || exit 1
exec ./node_modules/electron/dist/electron . "$@"
