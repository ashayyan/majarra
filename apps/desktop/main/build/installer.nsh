; P5-B3: uninstalling Majarra from Windows' own app list asks whether to delete its data too:
; chats, bots, memory, settings and downloaded voice models in %APPDATA%\majarra. The answer
; that keeps them (No) is the default button, so a stray Enter never deletes anything.
;
; A silent uninstall never asks and keeps the data, and so does the uninstall that an update
; runs. `--delete-app-data` deletes it without asking (electron-builder's own uninstaller handles
; that flag, so this macro leaves it alone). Saved keys are in Majarra's encrypted vault inside
; that same folder, so deleting it removes them too.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ${ifNot} ${Silent}
      ClearErrors
      ${GetParameters} $R0
      ${GetOptions} $R0 "--delete-app-data" $R1
      ${if} ${Errors}
        MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete your Majarra chats, bots, memory and settings from this PC?$\r$\n$\r$\nهل تريد حذف محادثاتك وبوتاتك وذاكرتك وإعداداتك في مجرة من هذا الحاسوب أيضًا؟" IDNO majarraKeepData
        RMDir /r "$APPDATA\${APP_FILENAME}"
        !ifdef APP_PRODUCT_FILENAME
          RMDir /r "$APPDATA\${APP_PRODUCT_FILENAME}"
        !endif
        !ifdef APP_PACKAGE_NAME
          RMDir /r "$APPDATA\${APP_PACKAGE_NAME}"
        !endif
        majarraKeepData:
      ${endIf}
    ${endIf}
  ${endIf}
!macroend
