#!/usr/bin/env bash
set -euo pipefail

REPO="CiscoZulfikar/LyricsFloat"
API_URL="https://api.github.com/repos/${REPO}/releases/latest"
RAW_ICON_URL="https://raw.githubusercontent.com/${REPO}/main/build/icon.png"

MODE="auto"
for arg in "$@"; do
  case "$arg" in
    --deb) MODE="deb" ;;
    --appimage) MODE="appimage" ;;
    --uninstall) MODE="uninstall" ;;
    -h|--help)
      echo "Usage: install-linux.sh [--deb | --appimage | --uninstall]"
      exit 0
      ;;
  esac
done

if [ "$MODE" = "uninstall" ]; then
  echo "Uninstalling LyricsFloat..."
  if command -v dpkg >/dev/null 2>&1 && dpkg -s lyricsfloat >/dev/null 2>&1; then
    sudo apt-get remove -y lyricsfloat || sudo dpkg -r lyricsfloat
  fi
  rm -f "${HOME}/.local/bin/lyricsfloat"
  rm -f "${HOME}/.local/share/applications/lyricsfloat.desktop"
  rm -f "${HOME}/.local/share/icons/hicolor/512x512/apps/lyricsfloat.png"
  echo "LyricsFloat removed."
  exit 0
fi

UNAME_ARCH="$(uname -m)"
case "$UNAME_ARCH" in
  x86_64|amd64)
    APPIMAGE_ARCH_RE='(x86_64|x64|amd64).*\.AppImage$'
    DEB_ARCH_RE='(amd64|x86_64|x64).*\.deb$'
    ;;
  aarch64|arm64)
    APPIMAGE_ARCH_RE='(arm64|aarch64).*\.AppImage$'
    DEB_ARCH_RE='(arm64|aarch64).*\.deb$'
    ;;
  *)
    echo "Unsupported architecture: $UNAME_ARCH" >&2
    exit 1
    ;;
esac

if ! command -v curl >/dev/null 2>&1; then
  echo "Error: curl is required to install LyricsFloat." >&2
  exit 1
fi

echo "Fetching latest LyricsFloat release metadata..."
pick_urls() {
  local json="$1"
  if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, re, sys
data = json.load(sys.stdin)
if isinstance(data, list):
    releases = data
else:
    releases = [data]
deb_re = re.compile(sys.argv[1], re.I)
app_re = re.compile(sys.argv[2], re.I)
for rel in releases:
    if not isinstance(rel, dict) or rel.get("draft"):
        continue
    assets = rel.get("assets") or []
    deb = next((a["browser_download_url"] for a in assets if deb_re.search(a.get("name", ""))), "")
    app = next((a["browser_download_url"] for a in assets if app_re.search(a.get("name", ""))), "")
    if deb or app:
        print(deb)
        print(app)
        sys.exit(0)
print("")
print("")
' "$DEB_ARCH_RE" "$APPIMAGE_ARCH_RE" <<< "$json"
  else
    local urls
    urls="$(printf '%s\n' "$json" | grep -oE '"browser_download_url":[[:space:]]*"[^"]+"' | sed -E 's/.*"([^"]+)"$/\1/' || true)"
    printf '%s\n' "$(printf '%s\n' "$urls" | grep -iE "$DEB_ARCH_RE" | head -n1 || true)"
    printf '%s\n' "$(printf '%s\n' "$urls" | grep -iE "$APPIMAGE_ARCH_RE" | head -n1 || true)"
  fi
}

LATEST_JSON="$(curl -fsSL -H "Accept: application/vnd.github+json" "$API_URL" || true)"
PARSED_URLS="$(pick_urls "$LATEST_JSON")"
DEB_URL="$(printf '%s\n' "$PARSED_URLS" | sed -n '1p')"
APPIMAGE_URL="$(printf '%s\n' "$PARSED_URLS" | sed -n '2p')"

# If /releases/latest is Windows-only (e.g. macOS/Linux are on a v*-beta* pre-release tag), check /releases
if [ -z "$DEB_URL" ] && [ -z "$APPIMAGE_URL" ]; then
  ALL_RELEASES_JSON="$(curl -fsSL -H "Accept: application/vnd.github+json" "https://api.github.com/repos/${REPO}/releases?per_page=15")"
  PARSED_URLS="$(pick_urls "$ALL_RELEASES_JSON")"
  DEB_URL="$(printf '%s\n' "$PARSED_URLS" | sed -n '1p')"
  APPIMAGE_URL="$(printf '%s\n' "$PARSED_URLS" | sed -n '2p')"
fi

if [ "$MODE" = "auto" ]; then
  if command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1 && [ -n "$DEB_URL" ]; then
    MODE="deb"
  else
    MODE="appimage"
  fi
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

if [ "$MODE" = "deb" ]; then
  if [ -z "$DEB_URL" ]; then
    echo "No matching .deb package found in latest release. Falling back to AppImage..."
    MODE="appimage"
  else
    echo "Downloading .deb package: $DEB_URL"
    curl -fL --progress-bar "$DEB_URL" -o "$TMP_DIR/lyricsfloat.deb"
    echo "Installing package (may prompt for sudo password)..."
    sudo apt-get update -qq || true
    sudo apt-get install -y "$TMP_DIR/lyricsfloat.deb"
    echo ""
    echo "LyricsFloat (Linux Beta) installed! Run 'lyricsfloat' from your terminal or launch it from your app menu."
    echo "Report Linux issues: https://github.com/${REPO}/issues"
    exit 0
  fi
fi

if [ -z "$APPIMAGE_URL" ]; then
  echo "Error: Could not find a Linux AppImage asset for $UNAME_ARCH in latest release." >&2
  exit 1
fi

BIN_DIR="${HOME}/.local/bin"
APP_DIR="${HOME}/.local/share/applications"
ICON_DIR="${HOME}/.local/share/icons/hicolor/512x512/apps"

mkdir -p "$BIN_DIR" "$APP_DIR" "$ICON_DIR"

echo "Downloading AppImage: $APPIMAGE_URL"
curl -fL --progress-bar "$APPIMAGE_URL" -o "$BIN_DIR/lyricsfloat"
chmod +x "$BIN_DIR/lyricsfloat"

curl -fsSL "$RAW_ICON_URL" -o "$ICON_DIR/lyricsfloat.png" || true

cat > "$APP_DIR/lyricsfloat.desktop" <<EOF
[Desktop Entry]
Name=LyricsFloat
Comment=Floating Synced Karaoke Lyrics & Media Miniplayer
Exec=${BIN_DIR}/lyricsfloat %U
Icon=lyricsfloat
Type=Application
Categories=AudioVideo;Audio;Music;
StartupWMClass=LyricsFloat
EOF

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APP_DIR" >/dev/null 2>&1 || true
fi

echo ""
echo "LyricsFloat installed to ${BIN_DIR}/lyricsfloat"
case ":${PATH}:" in
  *":${BIN_DIR}:"*)
    echo "Run 'lyricsfloat' in your terminal or open it from your application launcher!"
    ;;
  *)
    echo "Add ~/.local/bin to your PATH to run 'lyricsfloat' directly:"
    echo "  export PATH=\"\$HOME/.local/bin:\$PATH\""
    ;;
esac
