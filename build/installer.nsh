; Register available URL handlers. Windows keeps the user's default selection.
!define BROWSER_KEY "Software\Clients\StartMenuInternet\Acuminata"
!define URL_KEY "Software\Classes\Acuminata.URL"
!macro customInstall
  WriteRegStr SHCTX "${BROWSER_KEY}" "" "Acuminata"
  WriteRegStr SHCTX "${BROWSER_KEY}\DefaultIcon" "" '"$appExe",0'
  WriteRegStr SHCTX "${BROWSER_KEY}\shell\open\command" "" '"$appExe"'
  WriteRegStr SHCTX "${BROWSER_KEY}\Capabilities" "ApplicationName" "Acuminata"
  WriteRegStr SHCTX "${BROWSER_KEY}\Capabilities" "ApplicationDescription" "Acuminata Web Browser"
  WriteRegStr SHCTX "${BROWSER_KEY}\Capabilities" "ApplicationIcon" '"$appExe",0'
  WriteRegStr SHCTX "${BROWSER_KEY}\Capabilities\URLAssociations" "http" "Acuminata.URL"
  WriteRegStr SHCTX "${BROWSER_KEY}\Capabilities\URLAssociations" "https" "Acuminata.URL"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Acuminata" "${BROWSER_KEY}\Capabilities"
  WriteRegStr SHCTX "${URL_KEY}" "" "Acuminata URL"
  WriteRegStr SHCTX "${URL_KEY}" "URL Protocol" ""
  WriteRegStr SHCTX "${URL_KEY}\DefaultIcon" "" '"$appExe",0'
  WriteRegStr SHCTX "${URL_KEY}\shell\open\command" "" '"$appExe" -- "%1"'
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Acuminata"
  DeleteRegKey SHCTX "${BROWSER_KEY}"
  DeleteRegKey SHCTX "${URL_KEY}"
!macroend
