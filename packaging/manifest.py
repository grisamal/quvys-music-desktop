from pathlib import Path
import shutil
base = Path("Windows")
assert (base / "Quvys.exe").is_file()
with open("remove-files.nsh", "w", encoding="utf-8-sig") as out:
    for f in sorted(base.rglob("*"),key=lambda p:len(p.parts),reverse=True):
        name=str(f.relative_to(base)).replace("/","\\")
        print(('RMDir' if f.is_dir() else 'Delete')+' "$INSTDIR\\'+name+'"',file=out)
shutil.make_archive("Quvys-Windows-x64-Portable","zip",base)
