; Mosaic installer additions (included by electron-builder's NSIS script).
;
; Mosaic keeps all its data next to Mosaic.exe (data\, logs\, electron-data\, temp\). So:
;  - it installs, by default, into a folder in the user's own profile (not AppData, not Program Files),
;    and the user can choose any other folder they can write to;
;  - uninstalling or updating removes only the program files and NEVER the data folders.

!macro customInit
  ; first install, no folder given with /D=: use %USERPROFILE%\Mosaic instead of AppData\Local\Programs
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${if} $0 == ""
    !insertmacro GetDParameter $1
    ${if} $1 == ""
      StrCpy $INSTDIR "$PROFILE\${APP_FILENAME}"
    ${endif}
  ${endif}
!macroend

!macro customRemoveFiles
  ; Remove the program, keep the user's boards, settings, backups and logs.
  SetOutPath $TEMP
  FindFirst $R1 $R2 "$INSTDIR\*.*"
  mosaicRemoveLoop:
    StrCmp $R2 "" mosaicRemoveDone
    StrCmp $R2 "." mosaicRemoveNext
    StrCmp $R2 ".." mosaicRemoveNext
    StrCmp $R2 "data" mosaicRemoveNext
    StrCmp $R2 "logs" mosaicRemoveNext
    StrCmp $R2 "electron-data" mosaicRemoveNext
    StrCmp $R2 "temp" mosaicRemoveNext
    IfFileExists "$INSTDIR\$R2\*.*" 0 mosaicRemoveFile
      RMDir /r "$INSTDIR\$R2"
      Goto mosaicRemoveNext
    mosaicRemoveFile:
      Delete "$INSTDIR\$R2"
    mosaicRemoveNext:
      FindNext $R1 $R2
      Goto mosaicRemoveLoop
  mosaicRemoveDone:
  FindClose $R1
  ; only removed when nothing of the user's is left in it
  RMDir "$INSTDIR"
!macroend

; Double-clicking .mosaicpreset / .mosaicboard / .mosaictheme opens Mosaic (current Windows user only).
; Same keys as Settings → Presets and sharing → "Open with Mosaic" (src/main/fileTypes.ts).
!macro mosaicFileType EXT PROGID LABEL
  WriteRegStr HKCU "Software\Classes\${EXT}" "" "${PROGID}"
  WriteRegStr HKCU "Software\Classes\${PROGID}" "" "${LABEL}"
  WriteRegStr HKCU "Software\Classes\${PROGID}\DefaultIcon" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}",0'
  WriteRegStr HKCU "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
!macroend

!macro mosaicRemoveFileType EXT PROGID
  ReadRegStr $0 HKCU "Software\Classes\${EXT}" ""
  ${if} $0 == "${PROGID}"
    DeleteRegKey HKCU "Software\Classes\${EXT}"
  ${endif}
  DeleteRegKey HKCU "Software\Classes\${PROGID}"
!macroend

; electron-builder keeps a copy of the installer in AppData for auto-updates, which Mosaic doesn't have
; (and Mosaic stores nothing in AppData), so it is removed again.
!macro mosaicRemoveInstallerCopy
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\${APP_FILENAME}-updater"
!macroend

!macro customInstall
  !insertmacro mosaicRemoveInstallerCopy
  !insertmacro mosaicFileType ".mosaicpreset" "Mosaic.Preset" "Mosaic preset"
  !insertmacro mosaicFileType ".mosaicboard" "Mosaic.Board" "Mosaic board"
  !insertmacro mosaicFileType ".mosaictheme" "Mosaic.Theme" "Mosaic theme"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro mosaicRemoveFileType ".mosaicpreset" "Mosaic.Preset"
    !insertmacro mosaicRemoveFileType ".mosaicboard" "Mosaic.Board"
    !insertmacro mosaicRemoveFileType ".mosaictheme" "Mosaic.Theme"
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  ${endif}
!macroend
