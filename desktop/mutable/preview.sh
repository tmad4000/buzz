#!/bin/bash
# Build an independent copy of the current checkout using the installed fork's
# release sidecars. No developer signing identity is required for a local preview.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
cd "$root"
app=${1:-"/Applications/Buzz Mutable.app"}
if [[ ! -d "$app/Contents/MacOS" ]]; then echo "Pass the path to your installed Buzz Mutable.app."; exit 1; fi
target=$(rustc -vV | awk '/^host:/ {print $2}')
for sidecar in buzz-acp buzz-agent buzz-backend-kubernetes buzz-dev-mcp git-credential-nostr buzz; do
  file="desktop/src-tauri/binaries/$sidecar-$target"
  mkdir -p "$(dirname "$file")"
  if [[ ! -x "$file" ]]; then cp "$app/Contents/MacOS/$sidecar" "$file"; fi
done
swiftc -O desktop/mutable/Render.swift -o "desktop/src-tauri/binaries/buzz-mutable-render-$target"
pnpm install --frozen-lockfile
cd desktop
export BUZZ_BUILD_DEMO_SLUG=personal
pnpm tauri build --bundles app --config '{"productName":"Buzz Personal","identifier":"app.ideaflow.buzz.personal","plugins":{"deep-link":{"desktop":{"schemes":["buzz-demo-personal"]}}},"bundle":{"macOS":{"signingIdentity":"-","infoPlist":"../mutable/Personal.plist"}}}'
target_dir=$(cargo metadata --manifest-path src-tauri/Cargo.toml --format-version 1 --no-deps | /usr/bin/plutil -extract target_directory raw -o - -- -)
open "$target_dir/release/bundle/macos/Buzz Personal.app"
