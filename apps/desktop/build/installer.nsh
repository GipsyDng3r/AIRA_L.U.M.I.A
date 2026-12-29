; Les versions 0.1 à 0.6 s'appelaient « oria-desktop » : la mise à jour quitte leur dossier. L'installateur ne cherche un
; programme ouvert que dans le nouveau, donc celui de l'ancien est fermé ici. Tout y est déjà enregistré.
!macro customInit
  ${if} $INSTDIR == "$LOCALAPPDATA\Programs\oria-desktop"
    nsExec::Exec 'taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
    Pop $0
    Sleep 1500
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP_FILENAME}"
  ${endIf}
!macroend

; Si le nouveau programme n'a jamais été ouvert, les anciennes données sont encore là.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$APPDATA\ORIA"
  ${endIf}
!macroend
