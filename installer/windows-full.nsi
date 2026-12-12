Unicode true
RequestExecutionLevel admin
Name "Live Agent 2.0.0"
OutFile "../dist/Live-Agent-2.0.0-Windows-x64-Setup.exe"
InstallDir "$PROGRAMFILES64\Live Agent"
SetCompressor lzma
ShowInstDetails show
VIProductVersion "2.0.0.0"
VIAddVersionKey "ProductName" "Live Agent"
VIAddVersionKey "CompanyName" "MarcSoul"
VIAddVersionKey "FileDescription" "Live Agent · OBS Studio 33"
VIAddVersionKey "FileVersion" "2.0.0"
VIAddVersionKey "LegalCopyright" "MarcSoul"

!include "x64.nsh"
!include "StrFunc.nsh"
${StrStr}
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\MarcSoul.LiveAgent_is1"
!define SETTINGS "Software\MarcSoul\LiveAgent"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

LoadLanguageFile "${NSISDIR}\Contrib\Language files\English.nlf"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\Spanish.nlf"
LangString NeedsX64 ${LANG_ENGLISH} "Windows x64 is required."
LangString NeedsX64 ${LANG_SPANISH} "Se requiere Windows x64."
LangString CheckOBS ${LANG_ENGLISH} "Could not check whether OBS is closed."
LangString CheckOBS ${LANG_SPANISH} "No se pudo comprobar si OBS está cerrado."
LangString CloseOBS ${LANG_ENGLISH} "Close OBS Studio before installing Live Agent."
LangString CloseOBS ${LANG_SPANISH} "Cierra OBS Studio antes de instalar Live Agent."

Function .onInit
  ${IfNot} ${IsNativeAMD64}
    MessageBox MB_ICONSTOP "$(NeedsX64)"
    Abort
  ${EndIf}
  SetRegView 64
  ReadRegStr $0 HKLM "${SETTINGS}" "InstallDir"
  StrCmp $0 "" +2
    StrCpy $INSTDIR $0
  nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq obs64.exe" /NH'
  Pop $0
  Pop $1
  StrCmp $0 "0" +3
    MessageBox MB_ICONSTOP "$(CheckOBS)"
    Abort
  ${StrStr} $0 $1 "obs64.exe"
  StrCmp $0 "" +3
    MessageBox MB_ICONSTOP "$(CloseOBS)"
    Abort
FunctionEnd

Section "Live Agent"
  SetShellVarContext all
  SetRegView 64
  SetOverwrite on
  SetOutPath "$INSTDIR"
  File /r "payload\*"
  SetOutPath "$APPDATA\obs-studio\plugins\live-agent\bin\64bit"
  File "live-agent.dll"
  SetOutPath "$APPDATA\obs-studio\plugins\live-agent-transition\bin\64bit"
  File "live-agent-transition.dll"
  SetOutPath "$APPDATA\obs-studio\plugins\live-agent\data\locale"
  File "..\native\en-US.ini"
  WriteUninstaller "$INSTDIR\Uninstall-Live-Agent.exe"
  WriteRegStr HKLM "${SETTINGS}" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "${UNINSTALL}" "DisplayName" "Live Agent"
  WriteRegStr HKLM "${UNINSTALL}" "DisplayVersion" "2.0.0"
  WriteRegStr HKLM "${UNINSTALL}" "Publisher" "MarcSoul"
  WriteRegStr HKLM "${UNINSTALL}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${UNINSTALL}" "UninstallString" '"$INSTDIR\Uninstall-Live-Agent.exe"'
  WriteRegStr HKLM "${UNINSTALL}" "QuietUninstallString" '"$INSTDIR\Uninstall-Live-Agent.exe" /S'
SectionEnd

Section "Uninstall"
  SetShellVarContext all
  SetRegView 64
  !include "windows-installed-files.nsh"
  Delete "$APPDATA\obs-studio\plugins\live-agent\bin\64bit\live-agent.dll"
  Delete "$APPDATA\obs-studio\plugins\live-agent-transition\bin\64bit\live-agent-transition.dll"
  Delete "$APPDATA\obs-studio\plugins\live-agent\data\locale\en-US.ini"
  RMDir "$APPDATA\obs-studio\plugins\live-agent\data\locale"
  RMDir "$APPDATA\obs-studio\plugins\live-agent\data"
  !macro cleanPlugin name
    RMDir "$APPDATA\obs-studio\plugins\${name}\bin\64bit"
    RMDir "$APPDATA\obs-studio\plugins\${name}\bin"
    RMDir "$APPDATA\obs-studio\plugins\${name}"
  !macroend
  !insertmacro cleanPlugin live-agent
  !insertmacro cleanPlugin live-agent-transition
  Delete "$SMPROGRAMS\Live Agent\Live Agent.lnk"
  Delete "$SMPROGRAMS\Live Agent\Arranque y configuración.lnk"
  RMDir "$SMPROGRAMS\Live Agent"
  Delete "$INSTDIR\unins000.exe"
  Delete "$INSTDIR\unins000.dat"
  Delete "$INSTDIR\Uninstall-Live-Agent.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKLM "${UNINSTALL}"
  DeleteRegKey HKLM "${SETTINGS}"
SectionEnd
