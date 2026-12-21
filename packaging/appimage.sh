#!/bin/bash
set -euo pipefail
export ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 NO_STRIP=1
export QMAKE="$(command -v qmake)"
export PATH="$PWD:$PATH"
for name in linuxdeploy linuxdeploy-plugin-qt; do
  file="$name-x86_64.AppImage"
  curl -fsSL "https://github.com/linuxdeploy/$name/releases/download/continuous/$file" -o "$file"
  chmod +x "$file"
done
mkdir -p AppDir/usr/share/licenses
cp NOTICE.md LICENSE assets/OFL.txt vendor/miniaudio.h AppDir/usr/share/licenses/
export OUTPUT=Quvys-Linux-x86_64.AppImage
./linuxdeploy-x86_64.AppImage --appdir AppDir -e Quvys -d packaging/Quvys.desktop -i assets/quvys.png --plugin qt --output appimage
