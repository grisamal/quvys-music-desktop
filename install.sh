#!/bin/sh
set -eu
cd "$(dirname "$0")"
root=$PWD
dest="${XDG_DATA_HOME:-$HOME/.local/share}"
build=$(mktemp -d)
trap 'rm -rf "$build"' EXIT
cd "$build"
qt=$(command -v qmake6 || command -v qmake || true)
if [ -z "$qt" ] || ! "$qt" -query QT_VERSION |grep -q '^6\.'; then
  echo 'Нужны Qt 6 с qmake, компилятор C++17 и make. См. README.md.' >&2
  exit 1
fi
"$qt" "$root/Quvys.pro"
make -j2
install -Dm755 Quvys "$HOME/.local/bin/quvys-music"
install -Dm644 "$root/assets/quvys.png" "$dest/icons/hicolor/128x128/apps/quvys.png"
mkdir -p "$dest/applications"
sed "s|^Exec=.*|Exec=\"$HOME/.local/bin/quvys-music\"|" "$root/packaging/Quvys.desktop" > "$dest/applications/quvys-music.desktop"
echo "Установлено в $HOME/.local/bin/quvys-music"
