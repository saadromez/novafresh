!macro customInstall
  ${if} ${FileExists} "$appExe"
    SetOutPath "$INSTDIR"

    !ifdef MENU_FILENAME
      CreateDirectory "$SMPROGRAMS\${MENU_FILENAME}"
    !endif
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"

    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"

    ; Remove any stale per-user Desktop shortcut if per-machine ($DESKTOP = Public\Desktop) is active,
    ; so an old manual shortcut pointing to a deleted path doesn't stay blank or duplicate.
    ${if} "$DESKTOP" != "$PROFILE\Desktop"
    ${andIf} ${FileExists} "$PROFILE\Desktop\${SHORTCUT_NAME}.lnk"
      Delete "$PROFILE\Desktop\${SHORTCUT_NAME}.lnk"
    ${endif}

    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${endif}
!macroend
