Unicode True
!include "MUI2.nsh"
Name "Quvys Music"
OutFile "Quvys-Windows-x64-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Quvys Music"
RequestExecutionLevel user
SetCompressor zlib
!define MUI_ICON "assets\quvys.ico"
!define MUI_UNICON "assets\quvys.ico"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Quvys.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Russian"
!insertmacro MUI_LANGUAGE "English"
Section
 SetOutPath "$INSTDIR"
 File /r "Windows\*"
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 CreateShortcut "$SMPROGRAMS\Quvys Music.lnk" "$INSTDIR\Quvys.exe"
 CreateShortcut "$DESKTOP\Quvys Music.lnk" "$INSTDIR\Quvys.exe"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuvysMusic" "DisplayName" "Quvys Music"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuvysMusic" "DisplayIcon" "$INSTDIR\Quvys.exe"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuvysMusic" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
 Delete "$SMPROGRAMS\Quvys Music.lnk"
 Delete "$DESKTOP\Quvys Music.lnk"
 !include "remove-files.nsh"
 Delete "$INSTDIR\Uninstall.exe"
 RMDir "$INSTDIR"
 DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\QuvysMusic"
SectionEnd
