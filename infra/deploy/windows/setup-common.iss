; SPDX-License-Identifier: MIT
; Build only through scripts/build-server.ps1 with a verified payload.
#ifndef PayloadDir
  #error PayloadDir is required
#endif
#ifndef SourceVersion
  #error SourceVersion is required
#endif
#ifndef WindowsVersion
  #error WindowsVersion is required
#endif
#ifndef OutputPath
  #error OutputPath is required
#endif
#ifndef BuildSuffix
  #define BuildSuffix "-UNSIGNED-DEVELOPMENT"
#endif

[Setup]
AppId={{{#ProductGuid}}
AppName={#ProductName}
AppVersion={#SourceVersion}
VersionInfoVersion={#WindowsVersion}
VersionInfoProductVersion={#WindowsVersion}
VersionInfoTextVersion={#SourceVersion}
VersionInfoProductTextVersion={#SourceVersion}
AppPublisher=Birdesk
DefaultDirName={autopf}\Birdesk\{#ProductDirectory}
DefaultGroupName=Birdesk\{#ProductDirectory}
OutputDir={#OutputPath}
OutputBaseFilename={#ProductName}-Setup-{#SourceVersion}-windows-x64{#BuildSuffix}
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
MinVersion=10.0.17763
PrivilegesRequired=admin
WizardStyle=modern
Compression=lzma2
SolidCompression=yes
CloseApplications=no
RestartApplications=no
DisableProgramGroupPage=yes
DisableDirPage=yes
SetupIconFile={#PayloadDir}\smartassist.ico
UninstallDisplayIcon={app}\smartassist.ico
LicenseFile={#PayloadDir}\LICENSE
UninstallDisplayName={#ProductName}
SetupLogging=no

[Languages]
Name: "italian"; MessagesFile: "compiler:Languages\Italian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
italian.ModeTitle=Modalita di installazione
english.ModeTitle=Installation mode
italian.ModeDescription=Scegliere come utilizzare questo computer.
english.ModeDescription=Choose how this computer will be used.
italian.ModeHint=I dati esistenti vengono conservati. La modalita di un'installazione esistente non viene sostituita.
english.ModeHint=Existing data is preserved. An existing installation's mode is not replaced.
italian.Standalone=Postazione singola (questo PC): tutto locale, pronto subito
english.Standalone=Single PC (this workstation): local database, ready immediately
italian.Network=Server di rete LAN (piu postazioni): condividi il gestionale in negozio
english.Network=LAN network server (multi-workstation): share workspace across the shop
italian.Monolith=Server completo: assistenza remota, account e gestionale
english.Monolith=Full server: remote support, accounts and workspace
italian.Relay=Solo rendezvous/relay: trasporto remoto senza gestionale
english.Relay=Rendezvous/relay only: remote transport without workspace
italian.OriginTitle=Indirizzo pubblico HTTPS
english.OriginTitle=Public HTTPS address
italian.OriginDescription=DNS, certificati e proxy HTTPS devono essere configurati sul server.
english.OriginDescription=DNS, certificates and the HTTPS proxy must be configured on the server.
italian.OriginHint=Indicare solo l'origine HTTPS, per esempio https://assistenza.miodominio.it. Questo installer non configura automaticamente TLS o il firewall.
english.OriginHint=Enter the HTTPS origin, for example https://support.mydomain.com. This installer does not automatically configure TLS or the firewall.
italian.OriginLabel=Origine HTTPS:
english.OriginLabel=HTTPS origin:
italian.RelayTitle=Indirizzo del relay
english.RelayTitle=Relay address
italian.RelayDescription=Hostname DNS o indirizzo IPv4 raggiungibile dai client.
english.RelayDescription=DNS hostname or IPv4 address reachable by clients.
italian.RelayHint=Indicare un hostname senza protocollo, porta o percorso. Aprire solo le porte documentate in README.md.
english.RelayHint=Enter a hostname without protocol, port or path. Open only the ports documented in README.md.
italian.RelayLabel=Hostname o IPv4:
english.RelayLabel=Hostname or IPv4:
italian.ImportTitle=Importazione dati SmartAssist
english.ImportTitle=SmartAssist data import
italian.ImportDescription=Facoltativo, solo prima del primo avvio su una nuova installazione.
english.ImportDescription=Optional, only before first start on a new installation.
italian.ImportHint=Selezionare il pacchetto ZIP dati. L'originale resta invariato; il database di lavoro viene verificato e i PIN cifrati. Lasciare vuoto per iniziare senza clienti/interventi. Un database esistente non viene sovrascritto.
english.ImportHint=Select the data ZIP. The original remains unchanged; the working database is verified and PINs encrypted. Leave empty to begin without customers/repairs. Existing databases are never overwritten.
italian.ImportLabel=Archivio dati ZIP:
english.ImportLabel=Data ZIP archive:
italian.FrameworkMissing=Installare .NET Framework 4.8 e gli aggiornamenti di sicurezza Windows prima di continuare.
english.FrameworkMissing=Install .NET Framework 4.8 and Windows security updates before continuing.
italian.InvalidOrigin=Inserire un'origine HTTPS senza percorso, credenziali, query o frammento.
english.InvalidOrigin=Enter an HTTPS origin without path, credentials, query or fragment.
italian.InvalidHost=Inserire un hostname DNS o un indirizzo IPv4, senza protocollo o porta.
english.InvalidHost=Enter a DNS hostname or IPv4 address, without protocol or port.
italian.InvalidImport=Selezionare un file ZIP esistente. Per importare dati serve una nuova installazione.
english.InvalidImport=Select an existing ZIP file. Import requires a new installation.
italian.StopFailed=Impossibile fermare il servizio esistente. Nessun aggiornamento e stato avviato; controllare il servizio e riprovare.
english.StopFailed=Unable to stop the existing service. No update was started; inspect the service and retry.
italian.ConfigureFailed=Configurazione/importazione non riuscita. Il servizio resta fermo. Controllare le cartelle protette sotto ProgramData\Birdesk e README.md.
english.ConfigureFailed=Configuration/import failed. The service remains stopped. Inspect the protected directories under ProgramData\Birdesk and README.md.
italian.RemoveFailed=Impossibile rimuovere il servizio. La disinstallazione viene interrotta per conservare un'installazione gestibile.
english.RemoveFailed=Unable to remove the service. Uninstallation is stopped to preserve a manageable installation.
italian.FixedDirectory=Usare la directory fissa Program Files di questo prodotto. I percorsi personalizzati non sono consentiti.
english.FixedDirectory=Use this product's fixed Program Files directory. Custom application paths are not supported.
italian.FirstAccess=Apri le istruzioni per credenziali e primo accesso
english.FirstAccess=Open credentials and first-access instructions
italian.StartService=Avvia il servizio dopo configurazione e importazione
english.StartService=Start the service after configuration and import
#if ProductKind == "store"
italian.StartExistingOnly=STARTSTORE=1 richiede una postazione singola SmartAssist gia configurata. Verificare installazione e modalita prima di aggiornare.
english.StartExistingOnly=STARTSTORE=1 requires an existing standalone SmartAssist installation. Check the installation and mode before updating.
italian.UpdateNotReady=Aggiornamento sospeso. Controlla che il servizio, la configurazione e gli archivi di SmartAssist siano presenti e coerenti sul PC del negozio. Il servizio non e stato fermato.
english.UpdateNotReady=Update paused. Check the SmartAssist service, configuration and databases on the store computer. The service has not been stopped.
italian.DesktopBusy=SmartAssist e ancora aperto. Salva il lavoro e chiudi le altre finestre di SmartAssist prima di riprovare. Il servizio non e stato fermato.
english.DesktopBusy=SmartAssist is still open. Save your work and close other SmartAssist windows before retrying. The service has not been stopped.
italian.StoreKeptOff=Il servizio SmartAssist era fermo ed e rimasto fermo. Puoi riavviarlo dal menu Servizio.
english.StoreKeptOff=The SmartAssist service was stopped before the update and remains stopped. You can start it from the Service menu.
italian.RestoreFailed=Impossibile ripristinare il servizio dopo l'interruzione. Verifica l'installazione e lo stato del servizio SmartAssist sul PC del negozio.
english.RestoreFailed=Could not restore the service after interruption. Check the installation and the SmartAssist service on the store computer.
italian.StartingStandalone=Avvio del servizio SmartAssist e verifica del gestionale in corso...
english.StartingStandalone=Starting the SmartAssist service and checking workspace availability...
italian.StartFailedTitle=SmartAssist installato. Avvio da verificare.
english.StartFailedTitle=SmartAssist installed. Check service startup.
italian.StartFailed=Il servizio SmartAssist non ha confermato l'avvio (codice %1). Apri SmartAssist dal desktop e scegli Servizio per controllare lo stato e riprovare. I dati sono stati conservati.
english.StartFailed=The SmartAssist service did not confirm startup (code %1). Open SmartAssist from the desktop and use Service to check its status and retry. Your data has been preserved.
italian.OpenWorkspace=Avvia SmartAssist
english.OpenWorkspace=Launch SmartAssist
#else
italian.OpenWorkspace=Apri il gestionale nel browser
english.OpenWorkspace=Open the workspace in the browser
#endif
italian.ReadManual=Manuale locale e manutenzione
english.ReadManual=Local manual and maintenance

[Files]
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
#if ProductKind == "store"
Name: "{group}\{#ProductName}"; Filename: "{app}\SmartAssist.exe"; WorkingDir: "{app}"; IconFilename: "{app}\SmartAssist.exe"
Name: "{group}\{cm:ReadManual}"; Filename: "{app}\README.md"
Name: "{autodesktop}\SmartAssist"; Filename: "{app}\SmartAssist.exe"; WorkingDir: "{app}"; IconFilename: "{app}\SmartAssist.exe"
#else
Name: "{group}\{#ProductName}"; Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File ""{app}\open-workspace.ps1"""; WorkingDir: "{app}"; IconFilename: "{app}\smartassist.ico"; Check: HasWorkspace
Name: "{group}\{cm:FirstAccess}"; Filename: "{app}\FIRST-ACCESS.txt"
Name: "{group}\{cm:ReadManual}"; Filename: "{app}\README.md"
#endif

[Run]
#if ProductKind == "store"
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "{code:GetStartParameters}"; Description: "{cm:StartService}"; Flags: postinstall skipifsilent 64bit runascurrentuser runhidden waituntilterminated unchecked; Check: CanStartNetworkOrServer
Filename: "{app}\SmartAssist.exe"; Description: "{cm:OpenWorkspace}"; Flags: postinstall skipifsilent nowait runasoriginaluser; Check: CanOpenWorkspace
#else
Filename: "{sys}\notepad.exe"; Parameters: """{app}\FIRST-ACCESS.txt"""; Description: "{cm:FirstAccess}"; Flags: postinstall skipifsilent runasoriginaluser; Check: ConfigurationSucceeded
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "{code:GetStartParameters}"; Description: "{cm:StartService}"; Flags: postinstall skipifsilent 64bit runascurrentuser runhidden waituntilterminated unchecked; Check: CanStartNetworkOrServer
Filename: "{sys}\WindowsPowerShell\v1.0\powershell.exe"; Parameters: "-WindowStyle Hidden -NoProfile -ExecutionPolicy Bypass -File ""{app}\open-workspace.ps1"""; Description: "{cm:OpenWorkspace}"; Flags: postinstall skipifsilent 64bit runasoriginaluser unchecked; Check: CanOpenWorkspace
#endif

[UninstallDelete]
Type: files; Name: "{app}\BirdeskService.xml"
Type: files; Name: "{app}\installation.json"
Type: files; Name: "{app}\launch.json"
Type: files; Name: "{app}\FIRST-ACCESS.txt"
; Persistent ProgramData directories are deliberately never deleted.

[Code]
var
  ModePage: TInputOptionWizardPage;
  OriginPage, RelayPage: TInputQueryWizardPage;
  ImportPage: TInputFileWizardPage;
  Configured: Boolean;
#if ProductKind == "store"
  StartExistingStore: Boolean;
  InteractiveUpgrade, StoreWasRunning, ResumeOnCancel, CanRelaunch: Boolean;
  PreviousManifest: String;
  StartError: String;
#endif

function QuoteArgument(Value: String): String;
begin
  if (Pos('"', Value) > 0) or (Pos(#13, Value) > 0) or (Pos(#10, Value) > 0) then
    RaiseException('Invalid installation argument');
  Result := '"' + Value + '"';
end;

function GetProfile(Param: String): String;
begin
#if ProductKind == "store"
  Result := 'store';
#else
  if ModePage.SelectedValueIndex = 1 then Result := 'relay' else Result := 'monolith';
#endif
end;

function DataExists: Boolean;
begin
  Result := DirExists(ExpandConstant('{commonappdata}\Birdesk\') + GetProfile(''));
end;

function IsStandalone: Boolean;
begin
#if ProductKind == "store"
  Result := ModePage.SelectedValueIndex = 0;
#else
  Result := False;
#endif
end;

function IsNetworkOrServer: Boolean;
begin
  Result := not IsStandalone;
end;

function HasWorkspace: Boolean;
begin
  Result := GetProfile('') <> 'relay';
end;

function ConfigurationSucceeded: Boolean;
begin
  Result := Configured;
end;

function CanStartNetworkOrServer: Boolean;
begin
  Result := Configured and IsNetworkOrServer;
#if ProductKind == "store"
  { The upgrade already restored the previous state. No second Start action. }
  Result := Result and not InteractiveUpgrade;
#endif
end;

function CanOpenWorkspace: Boolean;
begin
  Result := Configured and HasWorkspace;
#if ProductKind == "store"
  if InteractiveUpgrade then Result := Result and StoreWasRunning and CanRelaunch;
#endif
end;

function GetManagerParameters(ActionName: String): String;
begin
  Result := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ' +
    QuoteArgument(ExpandConstant('{app}\manage-native.ps1')) +
    ' -Action ' + ActionName + ' -Profile ' + GetProfile('') +
    ' -AppDir ' + QuoteArgument(ExpandConstant('{app}'));
end;

function ExecPowerShell64(const Parameters, WorkingDir: String; var ResultCode: Integer): Boolean;
var OldRedir: Boolean;
begin
  OldRedir := EnableFsRedirection(False);
  try
    Result := Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Parameters, WorkingDir, SW_HIDE, ewWaitUntilTerminated, ResultCode);
  finally
    EnableFsRedirection(OldRedir);
  end;
end;

function GetStartParameters(Param: String): String;
begin
  Result := GetManagerParameters('Start') + ' -ShowErrors';
end;

function InitializeSetup: Boolean;
var Release: Cardinal;
begin
  Result := RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full', 'Release', Release) and (Release >= 528040);
  if not Result then MsgBox(CustomMessage('FrameworkMissing'), mbError, MB_OK);
end;

function GetFixedAppDir: String;
begin
  Result := ExpandConstant('{autopf}\Birdesk\{#ProductDirectory}');
end;

#if ProductKind == "store"
function InspectStore(var WasRunning: Boolean): Boolean;
var Parameters, Mode: String; Code: Integer;
begin
  { No user-supplied path, URL, service name or command line enters the probe.
    Only the exit code crosses the process boundary. Never open either database. }
  Result := False;
  WasRunning := False;
  if not FileExists(GetFixedAppDir + '\manage-native.ps1') or
     not FileExists(GetFixedAppDir + '\runtime-manifest.json') or
     not FileExists(GetFixedAppDir + '\SmartAssist.exe') then Exit;
  if IsStandalone then Mode := 'standalone' else Mode := 'network';
  Parameters := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "' +
    '$ErrorActionPreference=''Stop''; $mode=''' + Mode + '''; ' +
    '$app=Join-Path ([Environment]::GetFolderPath(''ProgramFiles'')) ''Birdesk\SmartAssist''; ' +
    '$data=Join-Path ([Environment]::GetFolderPath(''CommonApplicationData'')) ''Birdesk\store''; ' +
    '. (Join-Path $app ''native-common.ps1''); ' +
    '$i=Get-Content -Raw -LiteralPath (Assert-BirdeskNoReparsePath (Join-Path $app ''installation.json'')) | ConvertFrom-Json; ' +
    '$r=Get-Content -Raw -LiteralPath (Assert-BirdeskNoReparsePath (Join-Path $data ''installation-ready.json'')) | ConvertFrom-Json; ' +
    'foreach($m in @($i,$r)){if($m.schema -ne 1 -or $m.profile -ne ''store'' -or $m.store_mode -ne $mode){exit 1}}; ' +
    'if($i.service -ne ''BirdeskStore'' -or $i.data_dir -ne $data){exit 1}; ' +
    'foreach($name in @(''smartassist.sqlite3'',''store-auth.sqlite3'',''store.env'')){' +
    '$item=Get-Item -LiteralPath (Assert-BirdeskNoReparsePath (Join-Path $data $name)); ' +
    'if($item.PSIsContainer -or $item.Length -eq 0){exit 1}}; ' +
    '$cfg=Read-BirdeskEnvironment (Join-Path $data ''store.env''); ' +
    'if($cfg.BIRDESK_STORE_MODE -ne $mode -or $cfg.BIRDESK_PUBLIC_URL -ne $i.public_url){exit 1}; ' +
    'if($mode -eq ''network''){$null=Assert-BirdeskPublicOrigin $i.public_url} ' +
    'else{Assert-BirdeskStandaloneStart Start store standalone $i.public_url $data}; ' +
    '$s=Get-Service -Name BirdeskStore; if($s.Status -eq ''Running''){exit 20}; ' +
    'if($s.Status -eq ''Stopped''){exit 21}; exit 1"';
  if not ExecPowerShell64(Parameters, GetFixedAppDir, Code) then Exit;
  WasRunning := Code = 20;
  Result := WasRunning or (Code = 21);
end;

function CloseUpdateDesktop(const AckText: String): Boolean;
var Wnd: HWND; Ack, Attempt: Integer;
begin
  Result := False;
  Ack := StrToIntDef(AckText, 0);
  if (Ack <= 0) or (IntToStr(Ack) <> AckText) then Exit;
  Wnd := FindWindowByClassName('BirdeskSmartAssistMainWindow');
  if Wnd <> 0 then begin
    { The originating desktop validates the one-time acknowledgement. }
    if not PostMessage(Wnd, $8000 + 20, Ack, 0) then Exit;
    for Attempt := 1 to 100 do begin
      Sleep(100);
      if FindWindowByClassName('BirdeskSmartAssistMainWindow') = 0 then Break;
    end;
  end;
  Result := FindWindowByClassName('BirdeskSmartAssistMainWindow') = 0;
end;

function OriginalUserIsStandard: Boolean;
var Code: Integer;
begin
  { runasoriginaluser inherits elevation if Setup itself was started elevated. }
  Result := False;
  try
    if ExecAsOriginalUser(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'),
      '-NoProfile -NonInteractive -Command "$p=[Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()); ' +
      'if(-not $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)){exit 20}; exit 1"',
      GetFixedAppDir, SW_HIDE, ewWaitUntilTerminated, Code) then Result := Code = 20;
  except
    Result := False;
  end;
end;

function ExistingStandaloneStore: Boolean;
var Installed, Ready: AnsiString;
begin
  Result := IsStandalone and
    LoadStringFromFile(GetFixedAppDir + '\installation.json', Installed) and
    (Pos('"standalone"', String(Installed)) > 0) and
    LoadStringFromFile(ExpandConstant('{commonappdata}\Birdesk\store\installation-ready.json'), Ready) and
    (Pos('"standalone"', String(Ready)) > 0);
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if (CurPageID = wpFinished) and (StartError <> '') then begin
    WizardForm.FinishedHeadingLabel.Caption := CustomMessage('StartFailedTitle');
    WizardForm.FinishedLabel.Caption := StartError;
  end else if (CurPageID = wpFinished) and InteractiveUpgrade and not StoreWasRunning then
    WizardForm.FinishedLabel.Caption := CustomMessage('StoreKeptOff');
end;
#endif

procedure InitializeWizard;
var Existing: AnsiString;
begin
  Configured := False;
  ModePage := CreateInputOptionPage(wpSelectDir, CustomMessage('ModeTitle'), CustomMessage('ModeDescription'), CustomMessage('ModeHint'), True, False);
#if ProductKind == "store"
  ModePage.Add(CustomMessage('Standalone'));
  ModePage.Add(CustomMessage('Network'));
#else
  ModePage.Add(CustomMessage('Monolith'));
  ModePage.Add(CustomMessage('Relay'));
#endif
  ModePage.SelectedValueIndex := 0;
  if LoadStringFromFile(GetFixedAppDir + '\installation.json', Existing) then begin
    if (Pos('"network"', String(Existing)) > 0) or (Pos('"relay"', String(Existing)) > 0) then ModePage.SelectedValueIndex := 1;
    ModePage.CheckListBox.Enabled := False;
  end;
#if ProductKind == "store"
  if LoadStringFromFile(ExpandConstant('{commonappdata}\Birdesk\store\installation-ready.json'), Existing) then begin
    if Pos('"network"', String(Existing)) > 0 then ModePage.SelectedValueIndex := 1 else ModePage.SelectedValueIndex := 0;
    ModePage.CheckListBox.Enabled := False;
  end;
#else
  if not FileExists(GetFixedAppDir + '\installation.json') then begin
    if FileExists(ExpandConstant('{commonappdata}\Birdesk\relay\installation-ready.json')) and
      not FileExists(ExpandConstant('{commonappdata}\Birdesk\monolith\installation-ready.json')) then begin
      ModePage.SelectedValueIndex := 1;
      ModePage.CheckListBox.Enabled := False;
    end;
  end;
#endif
  OriginPage := CreateInputQueryPage(ModePage.ID, CustomMessage('OriginTitle'), CustomMessage('OriginDescription'), CustomMessage('OriginHint'));
  OriginPage.Add(CustomMessage('OriginLabel'), False);
  RelayPage := CreateInputQueryPage(OriginPage.ID, CustomMessage('RelayTitle'), CustomMessage('RelayDescription'), CustomMessage('RelayHint'));
  RelayPage.Add(CustomMessage('RelayLabel'), False);
  ImportPage := CreateInputFilePage(RelayPage.ID, CustomMessage('ImportTitle'), CustomMessage('ImportDescription'), CustomMessage('ImportHint'));
  ImportPage.Add(CustomMessage('ImportLabel'), 'ZIP (*.zip)|*.zip', '.zip');
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if PageID = OriginPage.ID then Result := IsStandalone or (GetProfile('') = 'relay') or DataExists;
  if PageID = RelayPage.ID then Result := (GetProfile('') <> 'relay') or DataExists;
  if PageID = ImportPage.ID then Result := (GetProfile('') = 'relay') or DataExists;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var Value, Remainder: String;
begin
  Result := True;
  if CurPageID = OriginPage.ID then begin
    Value := Trim(OriginPage.Values[0]);
    if (Length(Value) > 8) and (Value[Length(Value)] = '/') then Delete(Value, Length(Value), 1);
    Remainder := Copy(Value, 9, Length(Value));
    Result := (Copy(Value, 1, 8) = 'https://') and (Length(Remainder) > 0) and
      (Pos('/', Remainder) = 0) and (Pos(' ', Value) = 0) and (Pos('"', Value) = 0) and
      (Pos('@', Value) = 0) and (Pos('?', Value) = 0) and (Pos('#', Value) = 0) and (Pos('%', Value) = 0);
    if Result then OriginPage.Values[0] := Value else MsgBox(CustomMessage('InvalidOrigin'), mbError, MB_OK);
  end;
  if CurPageID = RelayPage.ID then begin
    Value := Trim(RelayPage.Values[0]);
    Result := (Length(Value) > 0) and (Pos(':', Value) = 0) and (Pos('/', Value) = 0) and
      (Pos('\', Value) = 0) and (Pos(' ', Value) = 0) and (Pos('"', Value) = 0) and (Pos('%', Value) = 0);
    if not Result then MsgBox(CustomMessage('InvalidHost'), mbError, MB_OK);
  end;
  if (CurPageID = ImportPage.ID) and (ImportPage.Values[0] <> '') then begin
    Result := not DataExists and FileExists(ImportPage.Values[0]) and (Lowercase(ExtractFileExt(ImportPage.Values[0])) = '.zip');
    if not Result then MsgBox(CustomMessage('InvalidImport'), mbError, MB_OK);
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var ResultCode: Integer;
#if ProductKind == "store"
    UpdateFlag, AckText: String;
#endif
begin
  Result := '';
  if Lowercase(ExpandConstant('{app}')) <> Lowercase(GetFixedAppDir) then begin
    Result := CustomMessage('FixedDirectory');
    Exit;
  end;
#if ProductKind == "store"
  { Refuse an ineligible unattended upgrade before stopping the old service. }
  StartExistingStore := WizardSilent and (ExpandConstant('{param:STARTSTORE|0}') = '1');
  if StartExistingStore and not ExistingStandaloneStore then begin
    Result := CustomMessage('StartExistingOnly');
    Exit;
  end;
  UpdateFlag := ExpandConstant('{param:UPDATEONLY|0}');
  AckText := ExpandConstant('{param:DESKTOPACK|}');
  if ((UpdateFlag <> '0') and (UpdateFlag <> '1')) or
     ((AckText <> '') and (UpdateFlag <> '1')) or
     ((UpdateFlag = '1') and WizardSilent) then begin
    Result := CustomMessage('UpdateNotReady');
    Exit;
  end;
  if not WizardSilent and ((UpdateFlag = '1') or FileExists(GetFixedAppDir + '\installation.json')) then begin
    if not ResumeOnCancel then begin
      if not InspectStore(StoreWasRunning) then begin
        Result := CustomMessage('UpdateNotReady');
        Exit;
      end;
      PreviousManifest := GetSHA256OfFile(GetFixedAppDir + '\runtime-manifest.json');
      InteractiveUpgrade := True;
    end;
    if (AckText <> '') and not CloseUpdateDesktop(AckText) then begin
      Result := CustomMessage('DesktopBusy');
      Exit;
    end;
    if FindWindowByClassName('BirdeskSmartAssistMainWindow') <> 0 then begin
      Result := CustomMessage('DesktopBusy');
      Exit;
    end;
  end;
#endif
  if FileExists(ExpandConstant('{app}\manage-native.ps1')) then begin
    if not ExecPowerShell64(GetManagerParameters('Stop'), ExpandConstant('{app}'), ResultCode) or (ResultCode <> 0) then begin
      Result := CustomMessage('StopFailed');
      Exit;
    end;
#if ProductKind == "store"
    ResumeOnCancel := InteractiveUpgrade and StoreWasRunning;
#endif
  end;
end;

#if ProductKind == "store"
procedure DeinitializeSetup;
var ResultCode: Integer; Manifest: String; Restored: Boolean;
begin
  { If Setup rolled back a cancelled copy, start ONLY the previous, verified
    runtime. Never start a partial payload or retry a failed migration. }
  if not ResumeOnCancel then Exit;
  Restored := False;
  try
    Manifest := GetFixedAppDir + '\runtime-manifest.json';
    if FileExists(Manifest) and (GetSHA256OfFile(Manifest) = PreviousManifest) then
      Restored := ExecPowerShell64(GetManagerParameters('Start'), GetFixedAppDir, ResultCode) and (ResultCode = 0);
  except
    Restored := False;
  end;
  if not Restored then MsgBox(CustomMessage('RestoreFailed'), mbError, MB_OK);
end;
#endif

function GetCustomSetupExitCode: Integer;
begin
  if Configured then Result := 0 else Result := 1;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var Parameters: String; ResultCode: Integer;
begin
  if CurStep = ssPostInstall then begin
#if ProductKind == "store"
    ResumeOnCancel := False;
#endif
    Parameters := GetManagerParameters('Configure');
#if ProductKind == "store"
    if IsStandalone then Parameters := Parameters + ' -StoreMode standalone' else Parameters := Parameters + ' -StoreMode network';
#endif
    if OriginPage.Values[0] <> '' then Parameters := Parameters + ' -PublicUrl ' + QuoteArgument(OriginPage.Values[0]);
    if RelayPage.Values[0] <> '' then Parameters := Parameters + ' -RelayHost ' + QuoteArgument(RelayPage.Values[0]);
    if ImportPage.Values[0] <> '' then Parameters := Parameters + ' -ImportZip ' + QuoteArgument(ImportPage.Values[0]);
    if not ExecPowerShell64(Parameters, ExpandConstant('{app}'), ResultCode) or (ResultCode <> 0) then
      RaiseException(CustomMessage('ConfigureFailed'));
#if ProductKind == "store"
    { Non-postinstall [Run] entries execute before ssPostInstall. Only start
      after Configure has registered the service and written both records. }
    if (InteractiveUpgrade and StoreWasRunning) or
       (not InteractiveUpgrade and IsStandalone and ((not WizardSilent) or StartExistingStore)) then begin
      WizardForm.StatusLabel.Caption := CustomMessage('StartingStandalone');
      WizardForm.FilenameLabel.Caption := '';
      Parameters := GetManagerParameters('Start');
      if IsStandalone then Parameters := Parameters + ' -RequireStandalone';
      if not ExecPowerShell64(Parameters, ExpandConstant('{app}'), ResultCode) or (ResultCode <> 0) then begin
        StartError := FmtMessage(CustomMessage('StartFailed'), [IntToStr(ResultCode)]);
        Log(StartError);
        if not WizardSilent then MsgBox(StartError, mbError, MB_OK);
        Exit;
      end;
    end;
    if InteractiveUpgrade and StoreWasRunning then CanRelaunch := OriginalUserIsStandard;
#endif
    Configured := True;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var ResultCode: Integer; Parameters: String;
begin
  if CurUninstallStep = usUninstall then begin
    Parameters := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ' + QuoteArgument(ExpandConstant('{app}\manage-native.ps1')) + ' -Action UninstallService -Profile ';
#if ProductKind == "store"
    Parameters := Parameters + 'store';
#else
    Parameters := Parameters + 'monolith';
#endif
    Parameters := Parameters + ' -AppDir ' + QuoteArgument(ExpandConstant('{app}'));
    if not ExecPowerShell64(Parameters, ExpandConstant('{app}'), ResultCode) or (ResultCode <> 0) then
      RaiseException(CustomMessage('RemoveFailed'));
  end;
end;
