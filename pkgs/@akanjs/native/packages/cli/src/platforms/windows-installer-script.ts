// The NSIS script of the Windows setup program, and the PowerShell script it stops the app with.
// windows-installer.ts fills them in and runs makensis.
//
// - Per user: %LOCALAPPDATA%\Programs\<name>, no administrator. The updates plugin swaps that folder by
//   renaming it and a sibling, which it could not do under Program Files without elevation.
// - `/S` installs silently (NSIS's own switch, what a remote update that runs setup.exe passes) and `/RUN`
//   starts the app after a silent install (an interactive one offers it on its last page); `/D=<dir>` picks
//   another folder, and without it a reinstall goes where the uninstall entry says the app is. A silent install
//   exits 2 when the new build did not take the folder's place, and 0 when it did.
// - WebView2: Windows 11 has it, and so does almost every Windows 10; LTSC editions do not. The installer
//   runs Microsoft's Evergreen Bootstrapper (embedded, 2 MB, it downloads the runtime) only when neither
//   the machine nor the user has one (docs: "Detect if a WebView2 Runtime is already installed");
//   `desktop.webview2: "standalone"` embeds the whole runtime for the CPU instead, for a PC offline at install.
// - One setup or uninstall of the app runs at a time: another one exits with 2 before it touches anything.
// - Whatever can fail without touching the installed app runs before it is stopped: free space, WebView2, the
//   new files, unpacked beside the folder (`<folder>.setup-new`), and the uninstaller
//   (`<folder>.setup-uninstall.exe`). The running copy is stopped by its path, so an unrelated program with the
//   same file name is left alone, and the folder is swapped by two renames, the first in the stop's pass that finds
//   nothing running; a failed swap puts the old folder back, and with /RUN the app in place is started again.
// - The folder is the app's: updates replace it whole, so the uninstaller lives beside it
//   (`<folder>.uninstall.exe`) and a reinstall or an uninstall removes all of it, but never what a junction in
//   it points to. A `/D=` folder must be empty or hold the app already; without the app's executable in it only
//   the entries this build made are removed.
// - The shortcut and the started app work in %LOCALAPPDATA%, not the app folder: Windows cannot rename a
//   folder that is some process's working directory, which is what an update does.

import { windowsVersion } from "./windows-version.ts";

/** The WebView2 Runtime's EdgeUpdate client id; its `pv` value is the installed version. */
const WEBVIEW2_CLIENT = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
const MIB = 1024 * 1024;

export interface InstallerInput {
  name: string;
  id: string;
  exe: string;
  version: string;
  build: number;
  /** The built app folder, copied whole. */
  folder: string;
  /** Its top-level files and folders: what an update or uninstall removes. */
  entries: { name: string; dir: boolean }[];
  /** Bytes the app folder takes on disk, and bytes the setup unpacks in all (the folder and the WebView2 setup). */
  space: { install: number; unpack: number };
  /** deepLinks.schemes: the uninstaller removes those the app registered for its own executable. */
  schemes: string[];
  /** The app's file types by their name in the registry (packages/desktop/src/fileTypes.ts), removed in the same way. */
  fileTypes: { progId: string; extensions: string[] }[];
  /**
   * An app that shows notifications: the COM class it registers for a click (packages/desktop/src/msix.ts), and the
   * script that takes back what Windows still holds of its notifications (FORGET_NOTIFICATIONS_SCRIPT).
   */
  notifications?: { activator: string; forgetScript: string };
  icon?: string;
  /** desktop.publisher: the Publisher Apps & features lists, and the setup program's company name. */
  publisher?: string;
  /** desktop.webview2's setup the installer runs where no WebView2 Runtime is: the bootstrapper or the whole runtime. */
  webview2Setup: string;
  stopScript: string;
  outFile: string;
  /** A command that signs the uninstaller makensis writes into the setup program, `%1` its path. */
  signUninstaller?: string;
}

/** `$` is NSIS's variable sigil; the names that reach a script cannot hold a quote (config.ts app.name). */
const nsis = (value: string) => value.replace(/\$/g, "$$$$");

const mib = (bytes: number) => Math.ceil(bytes / MIB);

const removal = (entries: InstallerInput["entries"]) =>
  entries
    .map(({ name, dir }) =>
      dir ? `  !insertmacro RemoveTree "$INSTDIR\\${nsis(name)}"` : `  Delete "$INSTDIR\\${nsis(name)}"`,
    )
    .join("\n");

const moveIn = (entries: InstallerInput["entries"]) =>
  entries.map(({ name }) => `      Rename "$INSTDIR.setup-new\\${nsis(name)}" "$INSTDIR\\${nsis(name)}"`).join("\n");

const unlink = (name: string, more = "") => `  ReadRegStr $0 HKCU "Software\\Classes\\${name}\\shell\\open\\command" ""
  \${If} $0 == '"$INSTDIR\\\${EXE}" "%1"'
    DeleteRegKey HKCU "Software\\Classes\\${name}"
${more}  \${EndIf}
`;

const unlinkTypes = (types: InstallerInput["fileTypes"]) =>
  types.map(({ progId, extensions }) =>
    unlink(
      progId,
      extensions
        .map((extension) => `Software\\Classes\\.${extension}`)
        .map(
          (key) => `    DeleteRegValue HKCU "${key}\\OpenWithProgids" "${progId}"
    ReadRegStr $1 HKCU "${key}" ""
    \${If} $1 == "${progId}"
      DeleteRegValue HKCU "${key}" ""
    \${EndIf}
    DeleteRegKey /ifempty HKCU "${key}\\OpenWithProgids"
    DeleteRegKey /ifempty HKCU "${key}"
`,
        )
        .join(""),
    ),
  );

//? The setup program is a 32-bit one, for which Windows keeps COM classes of the user's apart (WOW6432Node).
const unlinkNotifications = ({ activator, forgetScript }: NonNullable<InstallerInput["notifications"]>) => {
  const key = `Software\\Classes\\CLSID\\{${activator}}`;
  return `  File "/oname=$PLUGINSDIR\\forget-notifications.ps1" "${nsis(forgetScript)}"
  nsExec::Exec /TIMEOUT=60000 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\\forget-notifications.ps1" "\${APP_ID}"'
  Pop $0
  SetRegView 64
  ReadRegStr $0 HKCU "${key}\\LocalServer32" ""
  \${If} $0 == '"$INSTDIR\\\${EXE}" -ToastActivated'
    DeleteRegKey HKCU "${key}"
  \${EndIf}
  SetRegView 32
`;
};

const setupHeader = (input: InstallerInput) => {
  const version = windowsVersion(input.version, input.build);
  const icon = input.icon ? `!define MUI_ICON "${nsis(input.icon)}"\n!define MUI_UNICON "${nsis(input.icon)}"\n` : "";
  return `Unicode true
ManifestDPIAware true
ManifestLongPathAware true
SetCompressor /SOLID lzma
RequestExecutionLevel user
; /S does not hide NSIS's "Verifying installer" window (only a script's SilentInstall does), and a large setup takes
; over a second to verify, so the window painted over a kiosk. A truncated setup still fails to unpack into .setup-new.
CRCCheck off

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!define APP_NAME "${nsis(input.name)}"
!define EXE "${nsis(input.exe)}"
!define APP_ID "${nsis(input.id)}"
!define UNINSTALL_KEY "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${input.id}"
!define RUN_KEY "Software\\Microsoft\\Windows\\CurrentVersion\\Run"
!define STARTUP_APPROVED_KEY "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run"
!define RUN_ONCE_KEY "Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce"
!define AUMID_KEY "Software\\Classes\\AppUserModelId\\${input.id}"
!define WEBVIEW2_KEY "SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\${WEBVIEW2_CLIENT}"
!define APP_MB ${mib(input.space.install)}
!define UNPACK_MB ${mib(input.space.unpack)}

Name "\${APP_NAME}"
OutFile "${nsis(input.outFile)}"
${input.signUninstaller ? `!uninstfinalize '${input.signUninstaller}' = 0\n` : ""}
InstallDir "$LOCALAPPDATA\\Programs\\\${APP_NAME}"
InstallDirRegKey HKCU "\${UNINSTALL_KEY}" "InstallLocation"
BrandingText "\${APP_NAME} ${nsis(input.version)}"
VIProductVersion "${version}"
VIAddVersionKey "ProductName" "\${APP_NAME}"
VIAddVersionKey "ProductVersion" "${nsis(input.version)}"
VIAddVersionKey "FileVersion" "${version}"
VIAddVersionKey "FileDescription" "\${APP_NAME} Setup"
${input.publisher ? `VIAddVersionKey "CompanyName" "${nsis(input.publisher)}"\n` : ""}
${icon}!define MUI_FINISHPAGE_RUN "$INSTDIR\\\${EXE}"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Korean"
`;
};

const outcomeMacros = `Var AppStopped
Var RunAfter
Var AppInFolder

Function RunApp
  \${If} \${FileExists} "$INSTDIR\\\${EXE}"
    SetOutPath "$LOCALAPPDATA"
    Exec '"$INSTDIR\\\${EXE}"'
  \${EndIf}
FunctionEnd

!macro Fail MESSAGE
  DetailPrint "\${MESSAGE}"
  \${IfNot} \${Silent}
    MessageBox MB_ICONSTOP|MB_OK "\${MESSAGE}"
  \${EndIf}
  \${If} $AppStopped == 1
  \${AndIf} $RunAfter == 1
    Call RunApp
  \${EndIf}
  SetErrorLevel 2
  Abort
!macroend

!macro Warn MESSAGE
  DetailPrint "\${MESSAGE}"
  \${IfNot} \${Silent}
    MessageBox MB_ICONEXCLAMATION|MB_OK "\${MESSAGE}"
  \${EndIf}
!macroend

; Local\\, not Global\\: another user's setup installs into that user's own folder.
!macro OnlyOneSetup
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "Local\\akan-native-setup-\${APP_ID}") p .r0 ?e'
  Pop $1
  \${If} $0 = 0
  \${OrIf} $1 = 183
    \${IfNot} \${Silent}
      MessageBox MB_ICONSTOP|MB_OK "Another setup or uninstall of \${APP_NAME} is running."
    \${EndIf}
    SetErrorLevel 2
    Abort
  \${EndIf}
!macroend
`;

const folderMacros = (
  input: InstallerInput,
) => `; RMDir /r walks into a junction and empties its target; rd /s (Vista and later) removes the link itself.
; The path reaches cmd through the environment, so % ^ & in it stay literal. rd answers 0 even when a file stays.
!macro RemoveTree PATH
  StrCpy $R9 "\${PATH}"
  System::Call 'kernel32::SetEnvironmentVariable(t "AKAN_NATIVE_REMOVE", t R9)'
  nsExec::Exec '"$SYSDIR\\cmd.exe" /d /c rmdir /s /q "%AKAN_NATIVE_REMOVE%"'
  Pop $R9
!macroend

!macro RemoveLeftover PATH
  !insertmacro RemoveTree "\${PATH}"
  \${If} \${FileExists} "\${PATH}"
    !insertmacro Fail "\${PATH}, left by an earlier setup, could not be removed. \${APP_NAME} is left as it was."
  \${EndIf}
!macroend

!macro RemoveEntries
${removal(input.entries)}
!macroend

; $R6 is 1 when the folder held the app's exe before the uninstall stopped the app and deleted it.
!macro RemoveApp
  \${If} $R6 == 1
    !insertmacro RemoveTree "$INSTDIR"
  \${Else}
    !insertmacro RemoveEntries
  \${EndIf}
!macroend

; Windows refuses to rename a folder while a file in it is open: a stopped process's handles, and an antivirus
; scan of files just written, close a moment later. $R2 is "done" once the rename went through.
!macro RenameRetry FROM TO
  StrCpy $R2 0
  \${Do}
    ClearErrors
    Rename "\${FROM}" "\${TO}"
    \${IfNot} \${Errors}
      StrCpy $R2 "done"
      \${ExitDo}
    \${EndIf}
    IntOp $R2 $R2 + 1
    Sleep 250
  \${LoopWhile} $R2 < 40
!macroend

!macro RemoveSiblings SUFFIX
  FindFirst $R0 $R1 "$INSTDIR.\${SUFFIX}*"
  \${DoWhile} $R1 != ""
    \${If} \${FileExists} "$INSTDIR\\..\\$R1\\*.*"
      !insertmacro RemoveTree "$INSTDIR\\..\\$R1"
    \${Else}
      Delete "$INSTDIR\\..\\$R1"
    \${EndIf}
    FindNext $R0 $R1
  \${Loop}
  FindClose $R0
!macroend

; The installed app goes back to its folder from where the stop moved it; past that, the next setup puts it back.
!macro PutBack
  \${If} $AppInFolder == 1
  \${AndIf} \${FileExists} "$INSTDIR.setup-old\\\${EXE}"
    !insertmacro RenameRetry "$INSTDIR.setup-old" "$INSTDIR"
    \${If} $R2 != "done"
      !insertmacro Fail "\${APP_NAME} could not be moved back to $INSTDIR: it is in $INSTDIR.setup-old, which the next setup puts back."
    \${EndIf}
  \${EndIf}
!macroend

!macro CheckStaged
  \${IfNot} \${FileExists} "$INSTDIR.setup-new\\\${EXE}"
  \${OrIfNot} \${FileExists} "$INSTDIR.setup-new\\resources\\boot.json"
    !insertmacro PutBack
    !insertmacro Fail "The files unpacked into $INSTDIR.setup-new are incomplete: another program removed some, or an antivirus took one. \${APP_NAME} is left as it was."
  \${EndIf}
!macroend
`;

const checkFunctions = (input: InstallerInput) => `Function .onInit
  !insertmacro OnlyOneSetup
FunctionEnd

; A full disk ends the section inside File; a file that cannot be created only sets the error flag.
Function .onInstFailed
  SetOutPath "$LOCALAPPDATA"
  !insertmacro RemoveTree "$INSTDIR.setup-new"
  Delete "$INSTDIR.setup-uninstall.exe"
FunctionEnd

; /SOLID first unpacks what the setup carries into a file in $TEMP, which grows to all of it.
Function CheckSpace
  \${GetRoot} "$INSTDIR" $R0
  \${GetRoot} "$TEMP" $R1
  StrCpy $R2 \${APP_MB}
  StrCpy $R3 \${UNPACK_MB}
  \${If} $R0 == $R1
    IntOp $R2 $R2 + $R3
    StrCpy $R3 0
  \${EndIf}
  ClearErrors
  \${DriveSpace} "$R0\\" "/D=F /S=M" $R4
  \${IfNot} \${Errors}
    \${If} $R4 < $R2
      !insertmacro Fail "$R0 has $R4 MB free, and the setup needs $R2 MB there. \${APP_NAME} is left as it was."
    \${EndIf}
  \${EndIf}
  \${If} $R3 > 0
    ClearErrors
    \${DriveSpace} "$R1\\" "/D=F /S=M" $R4
    \${IfNot} \${Errors}
      \${If} $R4 < $R3
        !insertmacro Fail "$R1 has $R4 MB free, and the setup needs $R3 MB there to unpack in $TEMP. \${APP_NAME} is left as it was."
      \${EndIf}
    \${EndIf}
  \${EndIf}
FunctionEnd

Function WebView2Version
  SetRegView 64
  ReadRegStr $0 HKLM "\${WEBVIEW2_KEY}" "pv"
  SetRegView 32
  \${If} $0 == ""
  \${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKLM "\${WEBVIEW2_KEY}" "pv"
  \${EndIf}
  \${If} $0 == ""
  \${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "\${WEBVIEW2_KEY}" "pv"
  \${EndIf}
  \${If} $0 == "0.0.0.0"
    StrCpy $0 ""
  \${EndIf}
FunctionEnd

Function EnsureWebView2
  Call WebView2Version
  \${If} $0 != ""
    DetailPrint "WebView2 Runtime $0"
    Return
  \${EndIf}
  DetailPrint "Installing the WebView2 Runtime"
  File "/oname=$PLUGINSDIR\\MicrosoftEdgeWebview2Setup.exe" "${nsis(input.webview2Setup)}"
  ExecWait '"$PLUGINSDIR\\MicrosoftEdgeWebview2Setup.exe" /silent /install' $1
  DetailPrint "WebView2 Runtime setup exited with $1"
  Call WebView2Version
  \${If} $0 != ""
    DetailPrint "WebView2 Runtime $0"
    Return
  \${EndIf}
  \${If} \${Silent}
    !insertmacro Fail "The WebView2 Runtime could not be installed (setup exited with $1), and \${APP_NAME} does not start without it."
  \${EndIf}
  MessageBox MB_ICONEXCLAMATION|MB_OKCANCEL "The WebView2 Runtime could not be installed (setup exited with $1), and \${APP_NAME} does not start without it. Install \${APP_NAME} anyway?" IDOK webview2_anyway
  SetErrorLevel 2
  Abort
webview2_anyway:
  DetailPrint "Installing without the WebView2 Runtime"
FunctionEnd
`;

const installSection = (input: InstallerInput) => `Section "Install"
  \${If} \${Silent}
    \${GetParameters} $0
    ClearErrors
    \${GetOptions} $0 "/RUN" $1
    \${IfNot} \${Errors}
      StrCpy $RunAfter 1
    \${EndIf}
  \${EndIf}
  ; A setup cut off between its two renames left the app only in .setup-old.
  \${DirState} "$INSTDIR" $0
  \${If} $0 == -1
  \${AndIf} \${FileExists} "$INSTDIR.setup-old\\\${EXE}"
    Rename "$INSTDIR.setup-old" "$INSTDIR"
  \${EndIf}
  !insertmacro RemoveLeftover "$INSTDIR.setup-new"
  \${If} \${FileExists} "$INSTDIR\\\${EXE}"
  \${OrIfNot} \${FileExists} "$INSTDIR.setup-old\\\${EXE}"
    !insertmacro RemoveLeftover "$INSTDIR.setup-old"
  \${EndIf}
  Delete "$INSTDIR.setup-uninstall.exe"
  \${DirState} "$INSTDIR" $0
  \${If} $0 == 1
  \${AndIfNot} \${FileExists} "$INSTDIR\\\${EXE}"
  \${AndIf} "$INSTDIR" != "$LOCALAPPDATA\\Programs\\\${APP_NAME}"
    !insertmacro Fail "$INSTDIR holds other files. Install into an empty folder, or where \${APP_NAME} is installed."
  \${EndIf}
  Call CheckSpace
  InitPluginsDir
  Call EnsureWebView2
  SetOutPath "$INSTDIR.setup-new"
  ClearErrors
  File /r "${nsis(input.folder)}\\*"
  \${If} \${Errors}
    !insertmacro Fail "Some files could not be written to $INSTDIR.setup-new: the disk is full, this user may not write there, an antivirus holds a file, or a path is over 260 characters and long paths are not enabled."
  \${EndIf}
  ; SetOutPath is also the installer's working folder, which Windows does not let anyone rename.
  SetOutPath "$LOCALAPPDATA"
  !insertmacro CheckStaged
  ClearErrors
  WriteUninstaller "$INSTDIR.setup-uninstall.exe"
  \${If} \${Errors}
    !insertmacro Fail "The uninstaller could not be written to $INSTDIR.setup-uninstall.exe. \${APP_NAME} is left as it was."
  \${EndIf}
  File "/oname=$PLUGINSDIR\\stop-app.ps1" "${nsis(input.stopScript)}"
  ; nsExec waits forever by default: a stop script that hung once kept a setup waiting 16 minutes. Past the deadline it
  ; is ended and answers "timeout", which counts as a failed stop.
  ; With the app in the folder, the script moves the folder aside in the pass that finds nothing running: a watchdog
  ; that started the app again between a stop and a later rename kept the folder in use, and the setup failed.
  StrCpy $AppInFolder 0
  \${If} \${FileExists} "$INSTDIR\\\${EXE}"
    StrCpy $AppInFolder 1
    nsExec::Exec /TIMEOUT=60000 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\\stop-app.ps1" "$INSTDIR" -MoveTo "$INSTDIR.setup-old"'
  \${Else}
    nsExec::Exec /TIMEOUT=60000 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\\stop-app.ps1" "$INSTDIR"'
  \${EndIf}
  Pop $0
  \${If} $0 == 0
    StrCpy $AppStopped 1
  \${EndIf}
  !insertmacro CheckStaged
  \${If} $AppInFolder == 1
    ; Still in place when the script could not list the processes, or something kept the folder in use.
    \${IfNot} \${FileExists} "$INSTDIR.setup-old\\\${EXE}"
      !insertmacro RenameRetry "$INSTDIR" "$INSTDIR.setup-old"
      \${If} $R2 != "done"
        !insertmacro Fail "$INSTDIR is in use and could not be replaced; \${APP_NAME} is left as it was."
      \${EndIf}
    \${EndIf}
    !insertmacro RenameRetry "$INSTDIR.setup-new" "$INSTDIR"
    \${If} $R2 != "done"
      !insertmacro RenameRetry "$INSTDIR.setup-old" "$INSTDIR"
      \${If} $R2 != "done"
        !insertmacro Fail "Neither the new files nor the old ones could be moved back to $INSTDIR: \${APP_NAME} is in $INSTDIR.setup-old, which the next setup puts back."
      \${EndIf}
      !insertmacro Fail "The new files could not take the place of $INSTDIR; \${APP_NAME} is left as it was."
    \${EndIf}
    !insertmacro RemoveTree "$INSTDIR.setup-old"
  \${Else}
    !insertmacro RemoveEntries
    RMDir "$INSTDIR"
    \${DirState} "$INSTDIR" $0
    \${If} $0 == 1
      ClearErrors
${moveIn(input.entries)}
      \${If} \${Errors}
        !insertmacro Fail "Some files could not be moved into $INSTDIR."
      \${EndIf}
      !insertmacro RemoveTree "$INSTDIR.setup-new"
    \${Else}
      !insertmacro RenameRetry "$INSTDIR.setup-new" "$INSTDIR"
      \${If} $R2 != "done"
        !insertmacro Fail "$INSTDIR could not be made."
      \${EndIf}
    \${EndIf}
  \${EndIf}
  ClearErrors
  StrCpy $R0 "$INSTDIR.setup-uninstall.exe"
  StrCpy $R1 "$INSTDIR.uninstall.exe"
  System::Call 'kernel32::MoveFileEx(t R0, t R1, i 1) i .r0'
  \${If} $0 = 0
    SetErrors
  \${EndIf}
  CreateShortcut "$SMPROGRAMS\\\${APP_NAME}.lnk" "$INSTDIR\\\${EXE}"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "DisplayName" "\${APP_NAME}"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "DisplayVersion" "${nsis(input.version)}"
${input.publisher ? `  WriteRegStr HKCU "\${UNINSTALL_KEY}" "Publisher" "${nsis(input.publisher)}"\n` : ""}  WriteRegStr HKCU "\${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\\\${EXE}"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR.uninstall.exe"'
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR.uninstall.exe" /S'
  WriteRegDWORD HKCU "\${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "\${UNINSTALL_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "\${UNINSTALL_KEY}" "EstimatedSize" ${Math.ceil(input.space.install / 1024)}
  \${If} \${Errors}
    !insertmacro Warn "\${APP_NAME} is installed, but its uninstaller, Start menu shortcut or uninstall entry could not all be written."
  \${EndIf}
  \${If} $RunAfter == 1
    Call RunApp
  \${EndIf}
SectionEnd
`;

const uninstallSection = (input: InstallerInput) => `Function un.onInit
  !insertmacro OnlyOneSetup
  ReadRegStr $INSTDIR HKCU "\${UNINSTALL_KEY}" "InstallLocation"
  \${GetRoot} "$INSTDIR" $0
  \${If} $0 == ""
  \${OrIf} $INSTDIR == $0
  \${OrIf} $INSTDIR == "$0\\"
    \${IfNot} \${Silent}
      MessageBox MB_ICONSTOP|MB_OK "\${APP_NAME} is not installed for this user."
    \${EndIf}
    SetErrorLevel 2
    Abort
  \${EndIf}
FunctionEnd

Section "Uninstall"
  InitPluginsDir
  StrCpy $R6 0
  \${If} \${FileExists} "$INSTDIR\\\${EXE}"
    StrCpy $R6 1
  \${EndIf}
  File "/oname=$PLUGINSDIR\\stop-app.ps1" "${nsis(input.stopScript)}"
  ; With the exe named, the script deletes it in the pass that finds nothing running: a watchdog that starts the app
  ; again between a stop and a later delete kept the exe, and Delete /REBOOTOK needs an administrator.
  nsExec::Exec /TIMEOUT=60000 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\\stop-app.ps1" "$INSTDIR" "$INSTDIR\\\${EXE}"'
  Pop $0
  \${If} $0 != 0
    DetailPrint "$INSTDIR\\\${EXE} is still running and stays behind."
    SetErrorLevel 2
  \${EndIf}
  Delete "$SMPROGRAMS\\\${APP_NAME}.lnk"
  !insertmacro RemoveTree "$INSTDIR.previous"
  !insertmacro RemoveSiblings "update-"
  !insertmacro RemoveSiblings "failed-"
  !insertmacro RemoveSiblings "setup-"
  !insertmacro RemoveApp
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "\${UNINSTALL_KEY}"
  DeleteRegValue HKCU "\${RUN_KEY}" "\${APP_ID}"
  DeleteRegValue HKCU "\${STARTUP_APPROVED_KEY}" "\${APP_ID}"
  DeleteRegValue HKCU "\${RUN_ONCE_KEY}" "akan-native-update \${APP_ID}"
${[...input.schemes.map((scheme) => unlink(scheme)), ...unlinkTypes(input.fileTypes)].join("")}${input.notifications ? unlinkNotifications(input.notifications) : ""}  DeleteRegKey HKCU "\${AUMID_KEY}"
  Delete "$LOCALAPPDATA\\\${APP_ID}\\notification-icon.png"
  !insertmacro RemoveTree "$LOCALAPPDATA\\\${APP_ID}\\akan-native-updates"
  !insertmacro RemoveTree "$LOCALAPPDATA\\\${APP_ID}\\akan-native-updates-debug"
  !insertmacro RemoveTree "$LOCALAPPDATA\\\${APP_ID}\\akan-native-ends"
  Delete "$LOCALAPPDATA\\\${APP_ID}\\akan-native-relaunch.json"
  RMDir "$LOCALAPPDATA\\\${APP_ID}"
  ; Last: the uninstaller runs as a copy in $TEMP and the one started exits at once, so its file going marks the end.
  Delete "$INSTDIR.uninstall.exe"
SectionEnd
`;

//? In the order makensis reads them: a macro or a Var has to stand above the first line that uses it.
export const installerScript = (input: InstallerInput): string =>
  [
    setupHeader(input),
    outcomeMacros,
    folderMacros(input),
    checkFunctions(input),
    installSection(input),
    uninstallSection(input),
  ].join("\n");

/**
 * Stops every process running from the install folder, again for one started meanwhile, until none is left (up to
 * 10 s); given the app's exe, deletes it in the pass that finds none, so nothing can start it again, and given
 * `-MoveTo`, moves the folder there in that pass instead. Exits 1 when a process (or the exe) is left or cannot be
 * seen; a folder it could not move is left where it is, for the setup to try again. Through WMI: the installer is a
 * 32-bit program, so its PowerShell is too, and a 32-bit process cannot read a 64-bit one's path (Get-Process's Path
 * comes back empty).
 */
export const STOP_SCRIPT = `param([string]$Dir, [string]$Exe = '', [string]$MoveTo = '')
$ErrorActionPreference = 'Stop'
$prefix = [IO.Path]::GetFullPath($Dir).TrimEnd('\\') + '\\'
$running = { Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) } }
for ($i = 0; $i -lt 50; $i++) {
  $left = @(& $running)
  if ($left.Count -eq 0) {
    if ($MoveTo) {
      try { [IO.Directory]::Move($Dir, $MoveTo); exit 0 } catch { }
    } else {
      if (-not $Exe) { exit 0 }
      Remove-Item -LiteralPath $Exe -Force -ErrorAction SilentlyContinue
      if (-not (Test-Path -LiteralPath $Exe)) { exit 0 }
    }
  }
  $left | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 200
}
if ((& $running) -or ($Exe -and (Test-Path -LiteralPath $Exe))) { exit 1 }
`;

/**
 * Takes back the reminders Windows would still show for the removed app, and clears its notifications. While the app's
 * AppUserModelID is registered: Windows finds them by it.
 */
export const FORGET_NOTIFICATIONS_SCRIPT = `param([string]$App)
$ErrorActionPreference = 'SilentlyContinue'
$manager = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$notifier = $manager::CreateToastNotifier($App)
foreach ($toast in @($notifier.GetScheduledToastNotifications())) { $notifier.RemoveFromSchedule($toast) }
$manager::History.Clear($App)
`;
