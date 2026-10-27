; Keep the normal Start menu entry and the Run registration. Only the desktop
; shortcut is suppressed, including the optional finish-page callback.
!macro NSIS_HOOK_POSTINSTALL
  !insertmacro IsShortcutTarget "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    Delete "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}
  StrCpy $NoShortcutMode 1
  StrCpy $WixMode 0
!macroend
