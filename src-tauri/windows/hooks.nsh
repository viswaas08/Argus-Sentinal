!macro NSIS_HOOK_PREINSTALL
  nsExec::ExecToLog 'sc.exe stop ArgusHostAgent'
  Sleep 1500
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::ExecToLog 'sc.exe stop ArgusHostAgent'
  Sleep 1500
  nsExec::ExecToLog 'sc.exe delete ArgusHostAgent'
  IfFileExists "$INSTDIR\resources\argus-helper.exe" 0 +2
    nsExec::ExecToLog '"$INSTDIR\resources\argus-helper.exe" revoke-all'
  IfFileExists "$PROGRAMFILES64\ArgusSentinel\argus-agent.exe" 0 +3
    Delete "$PROGRAMFILES64\ArgusSentinel\argus-agent.exe"
    RMDir "$PROGRAMFILES64\ArgusSentinel"
!macroend
