Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "LogicLib.nsh"

!ifndef LIFE_EXE
    !error "Pass LIFE_EXE with the path to the self-contained Life.exe."
!endif
!ifndef OUTPUT_EXE
    !error "Pass OUTPUT_EXE with the installer output path."
!endif
!ifndef LIFE_VERSION
    !error "Pass LIFE_VERSION as a dotted numeric version."
!endif

!define PRODUCT "Life for Windows (WPF)"
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\LifeWpf"
!define STARTUP "Software\Microsoft\Windows\CurrentVersion\Run"

Name "${PRODUCT}"
OutFile "${OUTPUT_EXE}"
InstallDir "$LOCALAPPDATA\Programs\Life WPF"
VIProductVersion "${LIFE_VERSION}.0"
VIAddVersionKey "ProductName" "${PRODUCT}"
VIAddVersionKey "FileDescription" "Life WPF суулгагч"
VIAddVersionKey "FileVersion" "${LIFE_VERSION}"
VIAddVersionKey "ProductVersion" "${LIFE_VERSION}"
VIAddVersionKey "LegalCopyright" "Life"

!define MUI_ICON "..\Life.ico"
!define MUI_UNICON "..\Life.ico"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro check_running
    ${If} ${FileExists} "$INSTDIR\Life.exe"
        ClearErrors
        ExecWait '"$INSTDIR\Life.exe" --installer-status' $0
        ${If} ${Errors}
        ${OrIf} $0 != 0
            MessageBox MB_OK|MB_ICONEXCLAMATION "Мэдэгдлийн хэсгээс Life-ийг хаагаад суулгагчийг дахин ажиллуулна уу." /SD IDOK
            SetErrorLevel 2
            Abort
        ${EndIf}
    ${EndIf}
!macroend

Function .onInit
    SetShellVarContext current
    !insertmacro check_running
FunctionEnd

Function un.onInit
    SetShellVarContext current
    !insertmacro check_running
FunctionEnd

Section "Life"
    SetOutPath "$INSTDIR"
    ClearErrors
    File "/oname=Life.exe.new" "${LIFE_EXE}"
    ${If} ${Errors}
        Goto failed
    ${EndIf}

    Delete "$INSTDIR\Life.exe.previous"
    ${If} ${FileExists} "$INSTDIR\Life.exe"
        ClearErrors
        Rename "$INSTDIR\Life.exe" "$INSTDIR\Life.exe.previous"
        ${If} ${Errors}
            Goto failed
        ${EndIf}
    ${EndIf}

    ClearErrors
    Rename "$INSTDIR\Life.exe.new" "$INSTDIR\Life.exe"
    ${If} ${Errors}
        Goto restore
    ${EndIf}
    ClearErrors
    WriteUninstaller "$INSTDIR\Uninstall.exe"
    ${If} ${Errors}
        Delete "$INSTDIR\Life.exe"
        Goto restore
    ${EndIf}

    CreateShortcut "$SMPROGRAMS\Life for Windows (WPF).lnk" "$INSTDIR\Life.exe"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayName" "${PRODUCT}"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayVersion" "${LIFE_VERSION}"
    WriteRegStr HKCU "${UNINSTALL}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${UNINSTALL}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegStr HKCU "${UNINSTALL}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
    WriteRegStr HKCU "${UNINSTALL}" "DisplayIcon" "$INSTDIR\Life.exe"
    WriteRegDWORD HKCU "${UNINSTALL}" "NoModify" 1
    WriteRegDWORD HKCU "${UNINSTALL}" "NoRepair" 1
    Delete "$INSTDIR\Life.exe.previous"
    Goto done

    restore:
        ${If} ${FileExists} "$INSTDIR\Life.exe.previous"
            Rename "$INSTDIR\Life.exe.previous" "$INSTDIR\Life.exe"
        ${EndIf}
    failed:
        Delete "$INSTDIR\Life.exe.new"
        MessageBox MB_OK|MB_ICONSTOP "Life-ийг шинэчилж чадсангүй. Life-ийг хаагаад дахин оролдоно уу." /SD IDOK
        SetErrorLevel 3
        Abort
    done:
SectionEnd

Section "Uninstall"
    Delete "$INSTDIR\Life.exe"
    Delete "$INSTDIR\Life.exe.new"
    Delete "$INSTDIR\Life.exe.previous"
    Delete "$INSTDIR\Uninstall.exe"
    Delete "$SMPROGRAMS\Life for Windows (WPF).lnk"
    DeleteRegValue HKCU "${STARTUP}" "Life WPF"
    DeleteRegKey HKCU "${UNINSTALL}"
    RMDir "$INSTDIR"
SectionEnd
