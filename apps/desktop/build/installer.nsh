; Le dossier de données garde son ancien nom (voir src/main/store.ts) : la désinstallation doit le retirer elle-même.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$APPDATA\ORIA"
  ${endIf}
!macroend
