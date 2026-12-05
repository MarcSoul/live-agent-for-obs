#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 2 ]]; then
  echo "Uso: $0 <live-agent.plugin|instalador.pkg> <salida.pkg>" >&2
  exit 2
fi
input=$1
output="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
version=1.0.1
app_identity=${APP_IDENTITY:-}
installer_identity=${INSTALLER_IDENTITY:-}
if [[ -n "$app_identity" && -z "$installer_identity" || -z "$app_identity" && -n "$installer_identity" ]]; then
  echo "Indica APP_IDENTITY e INSTALLER_IDENTITY para firmar el instalador." >&2
  exit 2
fi
if [[ -e "$output" ]]; then
  echo "Elige un nombre de salida nuevo: $output" >&2
  exit 2
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
destination='Library/Application Support/obs-studio/plugins'
mkdir -p "$work/root/$destination" "$work/components"

if [[ -f "$input" && "$input" == *.pkg ]]; then
  pkgutil --expand-full "$input" "$work/expanded"
  input="$work/expanded/live-agent-component.pkg/Payload/$destination/live-agent.plugin"
fi
bundle="$work/root/$destination/live-agent.plugin"
test -f "$input/Contents/Info.plist"
ditto "$input" "$bundle"

if [[ -n "$app_identity" ]]; then
  cat > "$work/node-entitlements.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key>
  <true/>
</dict>
</plist>
PLIST
  bin="$bundle/Contents/MacOS"
  codesign --force --sign "$app_identity" --timestamp --options runtime \
    --entitlements "$work/node-entitlements.plist" "$bin/node"
  for tool in live-agent-keychain whisper-cli; do
    codesign --force --sign "$app_identity" --timestamp --options runtime "$bin/$tool"
  done
  codesign --force --sign "$app_identity" --timestamp --options runtime "$bundle"
fi
codesign --verify --deep --strict "$bundle"

pkgbuild --analyze --root "$work/root" "$work/components.plist"
if /usr/libexec/PlistBuddy -c 'Print :0:BundleIsRelocatable' "$work/components.plist" >/dev/null 2>&1; then
  /usr/libexec/PlistBuddy -c 'Set :0:BundleIsRelocatable false' "$work/components.plist"
fi
pkgbuild --identifier com.marcsoul.live-agent --version "$version" --install-location / \
  --root "$work/root" --component-plist "$work/components.plist" "$work/components/live-agent-component.pkg"

cat > "$work/distribution.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="1.0">
  <title>Live Agent</title>
  <options customize="never" allow-external-scripts="no" hostArchitectures="arm64,x86_64" rootVolumeOnly="true"/>
  <domains enable_currentUserHome="true" enable_anywhere="false" enable_localSystem="false"/>
  <allowed-os-versions><os-version min="13.5"/></allowed-os-versions>
  <choices-outline><line choice="live-agent"/></choices-outline>
  <choice id="live-agent" title="Live Agent"><pkg-ref id="com.marcsoul.live-agent"/></choice>
  <pkg-ref id="com.marcsoul.live-agent" version="$version">#live-agent-component.pkg</pkg-ref>
</installer-gui-script>
XML

build=(productbuild --distribution "$work/distribution.xml" --package-path "$work/components")
if [[ -n "$installer_identity" ]]; then
  build+=(--sign "$installer_identity")
fi
"${build[@]}" "$output"
if [[ -n "$installer_identity" ]]; then
  pkgutil --check-signature "$output"
fi
