!macro customInstall
  ${if} ${FileExists} "$appExe"
    SetOutPath "$INSTDIR"

    ; 1. Start Menu shortcut
    !ifdef MENU_FILENAME
      CreateDirectory "$SMPROGRAMS\${MENU_FILENAME}"
    !endif
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"

    ; 2. Primary NSIS Desktop shortcut (Public\Desktop when perMachine=true)
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"

    ; 3. Also repair/create per-user Desktop shortcut if it exists (NEVER delete a user's shortcut!)
    ${if} "$DESKTOP" != "$PROFILE\Desktop"
    ${andIf} ${FileExists} "$PROFILE\Desktop\*.*"
      CreateShortCut "$PROFILE\Desktop\${SHORTCUT_NAME}.lnk" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$PROFILE\Desktop\${SHORTCUT_NAME}.lnk" "${APP_ID}"
    ${endif}

    ; 4. Also repair/create OneDrive Desktop shortcut if OneDrive Desktop folder exists
    ${if} ${FileExists} "$PROFILE\OneDrive\Desktop\*.*"
      CreateShortCut "$PROFILE\OneDrive\Desktop\${SHORTCUT_NAME}.lnk" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      ClearErrors
      WinShell::SetLnkAUMI "$PROFILE\OneDrive\Desktop\${SHORTCUT_NAME}.lnk" "${APP_ID}"
    ${endif}

    System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
  ${endif}
!macroend
