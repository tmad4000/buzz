#!/usr/bin/env bash
# Provision these packages on the runner image. The Actions user only checks them.
set -euo pipefail

packages=(
  build-essential curl file libasound2-dev libayatana-appindicator3-dev
  libgtk-3-dev librsvg2-dev libssl-dev libwebkit2gtk-4.1-dev libxdo-dev patchelf wget
)
missing=()
for package in "${packages[@]}"; do
  if [[ $(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null) != installed ]]; then
    missing+=("$package")
  fi
done
if ((${#missing[@]})); then
  echo "::error::Missing system packages on the runner: ${missing[*]}" >&2
  exit 1
fi
