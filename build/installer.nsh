; Planwerk - Ergaenzungen fuer den Installer (electron-builder, NSIS).
; Beim Deinstallieren das Link-Protokoll "planwerk://" (pro Benutzer, HKCU) nur entfernen, wenn es auf DIESE
; Installation zeigt - und nie bei einem Update (dann traegt sich die neue Version beim Start wieder ein).
; Eine portable Version oder eine andere Installation, die sich eingetragen hat, bleibt eingetragen.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ReadRegStr $0 HKCU "Software\Classes\planwerk\shell\open\command" ""
    ${if} $0 == '"$INSTDIR\Planwerk.exe" -- "%1"'
      DeleteRegKey HKCU "Software\Classes\planwerk"
    ${endIf}
  ${endIf}
!macroend
