#!/bin/sh
set -eu
[ "$(uname -s)" = Linux ] || { echo "Требуется Linux" >&2; exit 1; }
[ "$(uname -m)" = x86_64 ] || { echo "Для этой архитектуры см. раздел «Сборка» в README" >&2; exit 1; }
base=https://github.com/quvys/quvys-music-desktop/releases/latest/download
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
file=Quvys-Linux-x86_64.AppImage
curl -fsSL --retry 2 "$base/$file" -o "$file"
curl -fsSL --retry 2 "$base/SHA256SUMS" -o sums
awk -v file="$file" '$2==file {print $1 "  " file}' sums | sha256sum -c -
chmod +x "$file"
./"$file" --appimage-extract >/dev/null
test -x squashfs-root/quvys-music-desktop
dest="${XDG_DATA_HOME:-$HOME/.local/share}"
mkdir -p "$dest/quvys" "$dest/applications" "$HOME/.local/bin"
release=$(mktemp -d "$dest/quvys/release.XXXXXXXX")
mv squashfs-root "$release/app"
printf '#!/bin/sh\nexec "%s/app/quvys-music-desktop" "$@"\n' "$release" > "$HOME/.local/bin/quvys-desktop"
chmod +x "$HOME/.local/bin/quvys-desktop"
entry="$dest/applications/quvys-music.desktop"
if [ -f "$dest/applications/quvys-desktop.desktop" ]; then entry="$dest/applications/quvys-desktop.desktop"; fi
cat > "$entry" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Quvys Music
Exec="$release/app/quvys-music-desktop"
Icon=$release/app/quvys-music-desktop.png
StartupWMClass=Quvys Music
Terminal=false
Categories=AudioVideo;Audio;Player;
DESKTOP
echo "Готово. Запусти Quvys Music из меню приложений."
