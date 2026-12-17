# SPDX-License-Identifier: MIT
# Pure PowerShell/.NET regressions. No Windows service/install/admin mutation.
param([string]$Repository = (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent))
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $Repository 'infra/deploy/windows/native-common.ps1')
Add-Type -AssemblyName System.IO.Compression
$Temporary = Join-Path ([IO.Path]::GetTempPath()) ('birdesk-windows-tests-' + [Guid]::NewGuid().ToString('N'))
$null = [IO.Directory]::CreateDirectory($Temporary)
$Passed = 0

function Assert-True([bool]$Condition, [string]$Message) { if (-not $Condition) { throw $Message } }
function Assert-Rejected([scriptblock]$Operation) {
    $Rejected = $false
    try { $null = & $Operation } catch { $Rejected = $true }
    if (-not $Rejected) { throw 'Expected the unsafe input to be rejected.' }
}
function Run-Test([string]$Name, [scriptblock]$Operation) {
    & $Operation
    $script:Passed++
    Write-Output "PASS $Name"
}
function New-TestArchive([string]$Name, [string]$Mutation = '') {
    # Container-only fixture. SQL integrity/migration/count proofs are performed
    # by the actual Rust import/tool commands, not simulated by this test.
    $Database = [Text.Encoding]::ASCII.GetBytes("SQLite format 3`0container test fixture")
    $Hasher = [Security.Cryptography.SHA256]::Create()
    try { $Hash = ([BitConverter]::ToString($Hasher.ComputeHash($Database))).Replace('-','').ToLowerInvariant() } finally { $Hasher.Dispose() }
    $Manifest = [ordered]@{
        schema = 1; type = 'birdesk-smartassist-import'; version = '2.0.0-rc.3'; created_at = '2026-12-06T00:00:00Z';
        database = @{path = 'smartassist.db'; size_bytes = $Database.Length; sha256 = $Hash};
        tables = @{customers = 0; repairs = 0; shop_config = 1}
    }
    if ($Mutation -eq 'hash') { $Manifest.database.sha256 = '0' * 64 }
    if ($Mutation -eq 'size') { $Manifest.database.size_bytes++ }
    if ($Mutation -eq 'count') { $Manifest.tables.customers = -1 }
    if ($Mutation -eq 'boolean') { $Manifest.schema = $true }
    $Json = $Manifest | ConvertTo-Json -Depth 6 -Compress
    if ($Mutation -eq 'duplicate-json') { $Json = $Json.Replace('"schema":1', '"schema":1,"schema":1') }
    $Zip = Join-Path $Temporary ($Name + '.zip')
    $File = [IO.File]::Open($Zip, [IO.FileMode]::CreateNew)
    $Archive = [IO.Compression.ZipArchive]::new($File, [IO.Compression.ZipArchiveMode]::Create, $false)
    try {
        $Files = @(@('manifest.json', [Text.Encoding]::UTF8.GetBytes($Json)), @('smartassist.db', $Database), @('LEGGIMI.txt', [Text.Encoding]::UTF8.GetBytes('Private fixture')))
        if ($Mutation -eq 'traversal') { $Files[2][0] = '../outside.txt' }
        if ($Mutation -eq 'duplicate-member') { $Files[2][0] = 'smartassist.db' }
        if ($Mutation -eq 'case') { $Files[1][0] = 'SmartAssist.db' }
        if ($Mutation -eq 'oversize') { $Files[2][1] = New-Object byte[] 65537 }
        foreach ($Pair in $Files) {
            $Entry = $Archive.CreateEntry($Pair[0])
            if ($Mutation -eq 'symlink' -and $Pair[0] -eq 'smartassist.db') { $Entry.ExternalAttributes = -1577123840 }
            $Stream = $Entry.Open()
            try { $Stream.Write($Pair[1], 0, $Pair[1].Length) } finally { $Stream.Dispose() }
        }
    } finally { $Archive.Dispose(); $File.Dispose() }
    return $Zip
}

try {
    Run-Test 'exact ZIP extracts only the verified database' {
        $Zip = New-TestArchive 'valid'
        $Destination = Join-Path $Temporary 'valid-out'
        $Result = Expand-BirdeskImportZip $Zip $Destination
        Assert-True (@(Get-ChildItem -LiteralPath $Destination).Count -eq 1) 'Unexpected files were extracted.'
        Assert-True ((Get-BirdeskSha256 $Result.Database) -eq $Result.Manifest.database.sha256) 'Database checksum changed.'
    }
    foreach ($Mutation in @('hash','size','count','boolean','duplicate-json','traversal','duplicate-member','case','oversize','symlink')) {
        $Current = $Mutation
        Run-Test "rejects $Current" {
            $Zip = New-TestArchive $Current $Current
            $Destination = Join-Path $Temporary ($Current + '-out')
            Assert-Rejected { Expand-BirdeskImportZip $Zip $Destination }
            Assert-True (-not (Test-Path -LiteralPath $Destination)) 'Failed extraction left an exposed/partial destination.'
        }
    }
    Run-Test 'never replaces an existing import directory' {
        $Destination = Join-Path $Temporary 'existing'
        $null = [IO.Directory]::CreateDirectory($Destination)
        [IO.File]::WriteAllText((Join-Path $Destination 'keep.txt'), 'unchanged')
        Assert-Rejected { Expand-BirdeskImportZip (Join-Path $Temporary 'valid.zip') $Destination }
        Assert-True ([IO.File]::ReadAllText((Join-Path $Destination 'keep.txt')) -eq 'unchanged') 'Existing data was modified.'
    }
    Run-Test 'HTTPS and relay origins reject injected or ambiguous values' {
        Assert-True ((Assert-BirdeskPublicOrigin 'https://assistenza.miodominio.it:8443/') -eq 'https://assistenza.miodominio.it:8443') 'Valid HTTPS origin rejected.'
        foreach ($Bad in @('http://example.com','https://user:pass@example.com','https://example.com/path','https://example.com/?q=1','https://example.com/#fragment','https://example.com/%00')) {
            Assert-Rejected { Assert-BirdeskPublicOrigin $Bad }
        }
        Assert-True ((Assert-BirdeskRelayHost 'relay.miodominio.it') -eq 'relay.miodominio.it') 'Valid relay DNS rejected.'
        foreach ($Bad in @('https://relay.example.com','relay.example.com:21117','bad host','host%PATH%',
                           'bad..test','bad_host','-bad.test','127.1','999.999.999.999','relay.test?query',
                           'demo.test','relay.EXAMPLE.com','demo.invalid','0.0.0.0','224.0.0.1','255.255.255.255')) {
            Assert-Rejected { Assert-BirdeskRelayHost $Bad }
        }
    }
    Run-Test 'native relay exports a stable, public-only UTF-8 client profile without any store' {
        $App = Join-Path $Temporary 'public app'
        $Data = Join-Path $Temporary 'relay-only'
        $null = [IO.Directory]::CreateDirectory($App)
        $null = [IO.Directory]::CreateDirectory($Data)
        $EnvPath = Join-Path $Data 'vps.env'
        $Config = "BIRDESK_DATA_DIR=$Data`nBIRDESK_ENV=relay-only`nBIRDESK_RELAY_ONLY=1`nBIRDESK_RENDEZVOUS_PORT=21116`nBIRDESK_RELAY_HOST=Demo.Local`nBIRDESK_NOTE=never-export-this`n"
        [IO.File]::WriteAllText($EnvPath, $Config)
        $KeyFile = Join-Path $Data 'id_ed25519.pub'
        $Key = [Convert]::ToBase64String([byte[]](1..32))
        [IO.File]::WriteAllText($KeyFile, "$Key`n")
        Export-BirdeskRelayProfile $Data $App
        $Path = Join-Path $App 'Birdesk-Server.birdesk.json'
        $Raw = [IO.File]::ReadAllText($Path)
        $Profile = $Raw | ConvertFrom-Json
        Assert-True ([IO.File]::ReadAllBytes($Path)[0] -eq 123) 'Client profiles must start with JSON, without a BOM.'
        Assert-True (($Profile.PSObject.Properties.Name -join ',') -ceq 'schema,rendezvous_server,relay_server,public_key,transport') 'Only five public fields are allowed.'
        Assert-True ($Profile.schema -eq 1 -and $Profile.transport -ceq 'native' -and $Profile.public_key -ceq $Key) 'Incorrect profile version, transport or key.'
        Assert-True ($Profile.rendezvous_server -ceq 'demo.local:21116' -and $Profile.relay_server -ceq 'demo.local:21117') 'Incorrect client endpoints.'
        $FingerprintPath = Join-Path $App 'Birdesk-Server.public-key.sha256.txt'
        $ExpectedFingerprint = 'ae216c2ef5247a3782c135efa279a3e4cdc61094270f5d2be58c6204b7a612c9'
        Assert-True ([IO.File]::ReadAllText($FingerprintPath) -ceq $ExpectedFingerprint) 'Fingerprint must hash the 32 decoded public bytes.'
        Assert-True (-not $Raw.Contains('never-export-this')) 'Extra local settings escaped.'
        Export-BirdeskRelayProfile $Data $App
        Assert-True ([IO.File]::ReadAllText($Path) -ceq $Raw) 'Profile changed on reinstall.'
        foreach ($Invalid in @('bad', ('A' * 43 + '='), [Convert]::ToBase64String([byte[]](1..64)))) {
            [IO.File]::WriteAllText($KeyFile, $Invalid)
            Assert-Rejected { Export-BirdeskRelayProfile $Data $App }
        }
        [IO.File]::WriteAllText($KeyFile, $Key)
        foreach ($Invalid in @('65531','21116:21117','0')) {
            [IO.File]::WriteAllText($EnvPath, $Config.Replace('21116', $Invalid))
            Assert-Rejected { Export-BirdeskRelayProfile $Data $App }
        }
        [IO.File]::WriteAllText($EnvPath, $Config.Replace('relay-only','production'))
        Assert-Rejected { Export-BirdeskRelayProfile $Data $App }
        foreach ($BadPath in @('', $App, " $Data", (Join-Path $Temporary 'another-server'))) {
            [IO.File]::WriteAllText($EnvPath, $Config.Replace("BIRDESK_DATA_DIR=$Data", "BIRDESK_DATA_DIR=$BadPath"))
            Assert-Rejected { Export-BirdeskRelayProfile $Data $App }
        }
        Assert-True ([IO.File]::ReadAllText($Path) -ceq $Raw) 'Malformed inputs replaced the valid profile.'
        Assert-True ([IO.File]::ReadAllText($FingerprintPath) -ceq $ExpectedFingerprint) 'Invalid configuration replaced the fingerprint.'
        [IO.File]::WriteAllText($EnvPath, $Config.Replace('PORT=21116','PORT=22116'))
        Export-BirdeskRelayProfile $Data $App
        Assert-True (([IO.File]::ReadAllText($Path) | ConvertFrom-Json).relay_server -ceq 'demo.local:22117') 'Preserved port ignored.'
        $RelayConfig = Get-BirdeskRelayConfig $Data
        Assert-True ($RelayConfig.RendezvousPort -eq 22116 -and $RelayConfig.RelayPort -eq 22117) 'Startup ports differ from export.'
    }
    Run-Test 'relay readiness checks the actual configuration before starting or restarting' {
        $Manager = Get-Content -LiteralPath (Join-Path $Repository 'infra/deploy/windows/manage-native.ps1') -Raw
        Assert-True ($Manager.Contains('foreach ($Port in @($RelayConfig.RendezvousPort, $RelayConfig.RelayPort))')) 'Readiness must use the configured ports.'
        Assert-True (([regex]::Matches($Manager, 'Wait-ApplicationReady \$RelayConfig')).Count -eq 2) 'Pass configured ports on both Start and Restart.'
        Assert-True ($Manager.IndexOf('$RelayConfig = Get-BirdeskRelayConfig $DataDir') -ge 0 -and
            $Manager.IndexOf('$RelayConfig = Get-BirdeskRelayConfig $DataDir') -lt $Manager.IndexOf('switch ($Action)')) 'Validate relay configuration before service changes.'
    }
    Run-Test 'the optional server is isolated and never launched by SmartAssist updates' {
        $Iss = Get-Content -LiteralPath (Join-Path $Repository 'infra/deploy/windows/setup-common.iss') -Raw
        Assert-True ($Iss -match 'ServerSetup.*Flags: dontcopy') 'Do not install server files into SmartAssist.'
        Assert-True ($Iss -match 'BirdeskServer-Setup\.exe.*RELAYONLY=1.*postinstall skipifsilent.*unchecked; Check: CanOfferRelay; BeforeInstall: PrepareRelaySetup') 'Secondary setup must be unchecked and interactive only.'
        Assert-True ($Iss -match 'Configured and not WizardSilent and not InteractiveUpgrade and not ServerExists') 'Do not offer during updates or to an existing server.'
        Assert-True ($Iss -match 'GetSHA256OfFile.*BirdeskServer-Setup\.exe.*ServerHash') 'Nested installer is not bound to the signed digest.'
        Assert-True ($Iss -match '(?s)RelayOnly and \(WizardSilent or not IsRelay or ServerExists\).*?Exit;.*?GetManagerParameters\(''Stop''\)') 'Check a nested installation before stopping any service.'
        Assert-True ($Iss -match '(?s)if HasWorkspace then begin.*?ImportZip.*?end else if RelayPage') 'Hidden import fields must not reach relay setup.'
        Assert-True ($Iss -notmatch 'New-NetFirewallRule|netsh ') 'Setup must not change firewall policy.'
        $Cleanup = ($Iss -split '\[UninstallDelete\]')[1].Split('[')[0]
        foreach ($Name in @('Birdesk-Server.birdesk.json', 'Birdesk-Server.public-key.sha256.txt')) {
            Assert-True ($Cleanup.Contains('Type: files; Name: "{app}\' + $Name + '"')) 'Public profile file missing from server uninstall cleanup.'
        }
        Assert-True ($Cleanup -notmatch 'commonappdata|filesandordirs|id_ed25519') 'Do not delete persistent server identity.'
    }
    Run-Test 'WinSW v2 XML escapes paths and uses a restricted service account' {
        $App = Join-Path $Temporary 'Program Files & Company'
        $Data = Join-Path $Temporary 'private data & profile'
        $Xml = New-BirdeskServiceXml 'BirdeskStore' 'store' $App $Data
        $Reparsed = [xml]$Xml.OuterXml
        Assert-True ($Reparsed.service.serviceaccount.domain -eq 'NT AUTHORITY') 'Invalid WinSW v2 account domain.'
        Assert-True ($Reparsed.service.serviceaccount.user -eq 'LocalService') 'Service would have elevated privileges.'
        Assert-True ($Reparsed.service.workingdirectory -eq $Data) 'XML path escaping failed.'
        Assert-True ($Reparsed.service.arguments -eq ('run "' + $Data + '"')) 'Store command arguments changed.'
        Assert-True ($Xml.OuterXml.Contains('&amp;')) 'XML did not escape ampersands.'
        $Relay = New-BirdeskServiceXml 'BirdeskServer' 'relay' $App $Data
        Assert-True ($Relay.service.arguments -eq 'relay') 'Relay selected the monolith command.'
        Assert-True ($Relay.service.env.name -eq 'BIRDESK_ENV_FILE') 'Private config file was not selected.'
        Assert-True ($Relay.service.startmode -ceq 'Manual' -and -not $Relay.SelectSingleNode('/service/delayedAutoStart')) 'A new relay must not start implicitly at reboot.'
        Assert-True ($Xml.service.startmode -ceq 'Automatic' -and $Xml.service.delayedAutoStart -ceq 'true') 'Store startup policy changed.'
        Assert-True (-not $Xml.OuterXml.Contains('BIRDESK_SECRET_KEY')) 'Private key appeared in the service XML.'
        Assert-Rejected { New-BirdeskServiceXml 'BirdeskStore' 'store' ($App + '%TEMP%') $Data }
    }
    Run-Test 'process argument quoting handles spaces trailing slash and quotes' {
        Assert-True ((ConvertTo-BirdeskProcessArgument 'C:\private data\') -ceq '"C:\private data\\"') 'Trailing backslash quoting failed.'
        Assert-True ((ConvertTo-BirdeskProcessArgument 'with"quote') -ceq '"with\"quote"') 'Embedded quote escaping failed.'
        Assert-Rejected { ConvertTo-BirdeskProcessArgument "bad`0argument" }
    }
    Run-Test 'environment files are data and duplicate assignments are refused' {
        $Path = Join-Path $Temporary 'test.env'
        [IO.File]::WriteAllText($Path, "BIRDESK_VALUE=`$(not-executed)`nBIRDESK_OTHER=ok`n")
        $Values = Read-BirdeskEnvironment $Path
        Assert-True ($Values['BIRDESK_VALUE'] -ceq '$(not-executed)') 'Configuration was evaluated.'
        [IO.File]::AppendAllText($Path, "BIRDESK_OTHER=duplicate`n")
        Assert-Rejected { Read-BirdeskEnvironment $Path }
    }
    Run-Test 'automatic startup only accepts matching standalone records and a local listener' {
        $Path = Join-Path $Temporary 'store.env'
        $Origin = 'http://127.0.0.1:8095'
        $Local = ('BIRDESK_STORE_MODE=standalone', 'BIRDESK_HTTP_BIND=127.0.0.1:8095', ('BIRDESK_PUBLIC_URL=' + $Origin)) -join [Environment]::NewLine
        Assert-Rejected { Assert-BirdeskStandaloneStart Start store standalone $Origin $Temporary }
        [IO.File]::WriteAllText($Path, $Local)
        Assert-BirdeskStandaloneStart Start store standalone $Origin $Temporary
        Assert-Rejected { Assert-BirdeskStandaloneStart Start store network $Origin $Temporary }
        Assert-Rejected { Assert-BirdeskStandaloneStart Start monolith standalone $Origin $Temporary }
        Assert-Rejected { Assert-BirdeskStandaloneStart Start store standalone 'https://shop.example' $Temporary }
        Assert-Rejected { Assert-BirdeskStandaloneStart Restart store standalone $Origin $Temporary }
        foreach ($Bad in @($Local.Replace('standalone', 'network'), $Local.Replace('BIND=127.0.0.1', 'BIND=0.0.0.0'), $Local.Replace($Origin, 'https://shop.example'))) {
            [IO.File]::WriteAllText($Path, $Bad)
            Assert-Rejected { Assert-BirdeskStandaloneStart Start store standalone $Origin $Temporary }
        }
    }
    Run-Test 'interactive standalone starts after configuration and reports startup failures before opening the desktop' {
        $IssText = Get-Content -LiteralPath (Join-Path $Repository 'infra/deploy/windows/setup-common.iss') -Raw
        $Post = [regex]::Match($IssText, '(?ms)procedure CurStepChanged\b.*?\r?\nend;').Value
        $Run = [regex]::Match($IssText, '(?ms)\[Run\].*?(?=\r?\n\[)').Value
        Assert-True ($Post -match '(?s)ssPostInstall.*ConfigureFailed.*not InteractiveUpgrade and IsStandalone and \(\(not WizardSilent\) or StartExistingStore\).*GetManagerParameters\(''Start''\).*if IsStandalone then Parameters := Parameters \+ '' -RequireStandalone''.*ExecPowerShell64.*ResultCode <> 0.*StartError :=.*Exit;.*Configured := True;') 'The standalone service must start and pass readiness before the app can be launched.'
        Assert-True ($Run -match 'SmartAssist\.exe.*postinstall skipifsilent.*Check: CanOpenWorkspace') 'The desktop launch must wait for successful installation.'
        foreach ($Line in ($Run -split '\r?\n')) {
            if ($Line.Contains('GetStartParameters')) {
                Assert-True ($Line -match 'postinstall skipifsilent.*unchecked; Check: CanStartNetworkOrServer') 'Only opt-in LAN/server service starts may use [Run].'
            }
        }
        Assert-True ($IssText.Contains('if Configured then Result := 0 else Result := 1;')) 'Failed startup must return a nonzero setup exit code.'
    }
    Run-Test 'in-app updates require the existing store and desktop acknowledgement before Stop' {
        $Iss = Get-Content -LiteralPath (Join-Path $Repository 'infra/deploy/windows/setup-common.iss') -Raw
        $Pre = [regex]::Match($Iss, '(?ms)function PrepareToInstall\b.*?\r?\nend;').Value
        $Ack = [regex]::Match($Iss, '(?ms)function CloseUpdateDesktop\b.*?\r?\nend;').Value
        Assert-True ($Pre -match '(?s)UPDATEONLY\|0.*DESKTOPACK\|.*UpdateFlag = ''1''\) and WizardSilent.*UpdateNotReady.*not WizardSilent and \(\(UpdateFlag = ''1''\) or FileExists.*InspectStore\(StoreWasRunning\).*CloseUpdateDesktop\(AckText\).*DesktopBusy.*GetManagerParameters\(''Stop''\)') 'An update can stop the service before validation or desktop shutdown.'
        Assert-True ($Ack -match '(?s)Ack <= 0.*IntToStr\(Ack\) <> AckText.*BirdeskSmartAssistMainWindow.*PostMessage\(Wnd, \$8000 \+ 20, Ack, 0\).*for Attempt := 1 to 100.*Sleep\(100\).*Result := FindWindowByClassName.*= 0') 'An unrelated or busy desktop must not be forced closed.'
    }
    Run-Test 'synthetic upgrade probe distinguishes Running, Stopped and an incomplete installation' {
        $Iss = Get-Content -LiteralPath (Join-Path $Repository 'infra/deploy/windows/setup-common.iss') -Raw
        $Probe = [regex]::Match($Iss, '(?ms)function InspectStore\b.*?Parameters := (.*?);[\r\n]+\s*if not ExecPowerShell64').Groups[1].Value
        # Decode the Pascal string literals, substituting only the two known mode names.
        $Literals = [regex]::Matches($Probe.Replace("' + Mode + '", 'MODE_FIXTURE'), "'((?:[^']|'')*)'")
        $Command = ($Literals | ForEach-Object { $_.Groups[1].Value.Replace("''","'") }) -join ''
        $Source = [regex]::Match($Command, ' -Command "(.*)"$').Groups[1].Value
        Assert-True ($Source.Contains('MODE_FIXTURE')) 'Missing Store probe command.'
        $Tokens = $null
        $Errors = $null
        $null = [Management.Automation.Language.Parser]::ParseInput($Source, [ref]$Tokens, [ref]$Errors)
        Assert-True ($Errors.Count -eq 0) 'Invalid PowerShell syntax in the update probe.'
        # Substitute in-memory fixtures for the entire filesystem root and SCM
        # before creating the test block. Only synthetic files are referenced.
        $Source = [regex]::Replace($Source, '\$app=Join-Path .*?\. \(Join-Path \$app ''native-common.ps1''\); ', '')
        $Source = $Source.Replace('Get-Service -Name BirdeskStore', '$SyntheticService') -replace '\bexit (\d+)', 'return $1'
        Assert-True ($Source -notmatch 'GetFolderPath|Get-Service|Get-CimInstance|native-common|[A-Za-z]:\\|\bexit\b') 'Probe must use only the test directories and fake service.'
        $app = Join-Path $Temporary 'test app'
        $data = Join-Path $Temporary 'test store'
        $null = [IO.Directory]::CreateDirectory($app)
        $null = [IO.Directory]::CreateDirectory($data)
        $Installed = Join-Path $app 'installation.json'
        $Ready = Join-Path $data 'installation-ready.json'
        $Config = Join-Path $data 'store.env'
        $Database = Join-Path $data 'smartassist.sqlite3'
        $Auth = Join-Path $data 'store-auth.sqlite3'
        foreach ($Mode in 'standalone','network') {
            $Url = if ($Mode -eq 'standalone') { 'http://127.0.0.1:8095' } else { 'https://store.example' }
            $Record = @{schema=1; profile='store'; store_mode=$Mode; public_url=$Url; service='BirdeskStore'; data_dir=$data}
            $Json = $Record | ConvertTo-Json
            [IO.File]::WriteAllText($Installed, $Json)
            [IO.File]::WriteAllText($Ready, $Json)
            [IO.File]::WriteAllLines($Config, [string[]]@("BIRDESK_STORE_MODE=$Mode","BIRDESK_PUBLIC_URL=$Url",'BIRDESK_HTTP_BIND=127.0.0.1:8095'))
            [IO.File]::WriteAllText($Database, 'synthetic')
            [IO.File]::WriteAllText($Auth, 'synthetic')
            $Script = [scriptblock]::Create($Source.Replace('MODE_FIXTURE',$Mode))
            $SyntheticService = @{Status='Running'}
            Assert-True ((& $Script) -eq 20) 'Running service was not recognized.'
            $SyntheticService.Status='Stopped'
            Assert-True ((& $Script) -eq 21) 'Stopped service must not restart.'
            $SyntheticService.Status='StopPending'
            Assert-True ((& $Script) -eq 1) 'Pending service transition must block the upgrade.'
            $SyntheticService.Status='Running'
            [IO.File]::WriteAllText($Ready, $Json.Replace($Mode,'other'))
            Assert-True ((& $Script) -eq 1) 'Inconsistent mode markers were accepted.'
            [IO.File]::WriteAllText($Ready, $Json)
            [IO.File]::WriteAllText($Auth, '')
            Assert-True ((& $Script) -eq 1) 'Empty authentication archive was accepted.'
            [IO.File]::Delete($Database)
            Assert-Rejected { & $Script }
        }
    }
    Run-Test 'interactive upgrades restore active services and only relaunch as a standard user' {
        $Iss = Get-Content -LiteralPath (Join-Path $Repository 'infra/deploy/windows/setup-common.iss') -Raw
        $Post = [regex]::Match($Iss, '(?ms)procedure CurStepChanged\b.*?\r?\nend;').Value
        $Rollback = [regex]::Match($Iss, '(?ms)procedure DeinitializeSetup\b.*?\r?\nend;').Value
        Assert-True ($Iss.Contains('ResumeOnCancel := InteractiveUpgrade and StoreWasRunning;')) 'Cancellation restore must be limited to a previously running service.'
        Assert-True ($Rollback -match '(?s)if not ResumeOnCancel then Exit;.*GetSHA256OfFile\(Manifest\) = PreviousManifest.*GetManagerParameters\(''Start''\).*RestoreFailed') 'A cancelled copy must only restart the verified previous service.'
        Assert-True ($Post -match '(?s)ResumeOnCancel := False.*ConfigureFailed.*InteractiveUpgrade and StoreWasRunning.*GetManagerParameters\(''Start''\).*CanRelaunch := OriginalUserIsStandard.*Configured := True') 'A LAN upgrade must await readiness before relaunch.'
        Assert-True ($Iss.Contains('Result := Result and not InteractiveUpgrade;')) 'An upgrade must not expose a second manual service start.'
        Assert-True ($Iss -match '(?s)SmartAssist\.exe"; Description:.*runasoriginaluser; Check: CanOpenWorkspace.*StoreWasRunning and CanRelaunch.*ExecAsOriginalUser.*WindowsBuiltInRole\]::Administrator') 'Do not relaunch the desktop with administrative rights.'
    }
    Run-Test 'silent startup is opt-in and rejects fresh or non-standalone installs before service stop' {
        $IssText = Get-Content -LiteralPath (Join-Path $Repository 'infra/deploy/windows/setup-common.iss') -Raw
        $Pre = [regex]::Match($IssText, '(?ms)function PrepareToInstall\b.*?\r?\nend;').Value
        $Check = [regex]::Match($IssText, '(?ms)function ExistingStandaloneStore\b.*?\r?\nend;').Value
        Assert-True ($Pre.Contains("WizardSilent and (ExpandConstant('{param:STARTSTORE|0}') = '1')")) 'Silent installs must not start by default.'
        Assert-True ($Pre -match '(?s)StartExistingStore and not ExistingStandaloneStore.*Exit;.*GetManagerParameters\(''Stop''\)') 'An ineligible silent update must be refused before Stop.'
        Assert-True ($Check -match '(?s)IsStandalone.*installation\.json.*"standalone".*installation-ready\.json.*"standalone"') 'Silent startup must require both standalone installation records.'
        $Mgr = Get-Content -LiteralPath (Join-Path $Repository 'infra/deploy/windows/manage-native.ps1') -Raw
        Assert-True ($Mgr -match '(?s)if \(\$RequireStandalone\).*Assert-BirdeskStandaloneStart.*Start-Service.*Wait-ApplicationReady') 'The actual preserved mode must be checked before automatic startup.'
    }
    Run-Test 'Inno Setup script never expands {app} before initialization' {
        $IssPath = Join-Path $Repository 'infra/deploy/windows/setup-common.iss'
        $IssText = Get-Content -LiteralPath $IssPath -Raw
        foreach ($Fn in @('InitializeSetup', 'InitializeWizard')) {
            $Match = [regex]::Match($IssText, "(?ms)(?:function|procedure)\s+$Fn\b.*?\r?\nend;")
            Assert-True $Match.Success "Missing $Fn in setup-common.iss."
            Assert-True (-not $Match.Value.Contains('{app}')) "$Fn expanded {app} before directory initialization."
        }
    }
    Run-Test 'Birdesk and SmartAssist ship distinct Windows icons at standard and high DPI' {
        $Hashes = @{}
        foreach ($Product in 'birdesk','smartassist') {
            $IconPath = Join-Path $Repository "branding/$Product.ico"
            $Hashes[$Product] = Get-BirdeskSha256 $IconPath
            $Bytes = [IO.File]::ReadAllBytes($IconPath)
            Assert-True ([BitConverter]::ToUInt32($Bytes, 0) -eq 65536) "Invalid $Product ICO header."
            $Sizes = @{}
            for ($i = 0; $i -lt [BitConverter]::ToUInt16($Bytes, 4); $i++) {
                $Index = 6 + 16 * $i
                $Size = if ($Bytes[$Index]) { [int]$Bytes[$Index] } else { 256 }
                $Offset = [BitConverter]::ToUInt32($Bytes, $Index + 12)
                $Length = [BitConverter]::ToUInt32($Bytes, $Index + 8)
                Assert-True ($Length -gt 24 -and $Offset + $Length -le $Bytes.Length) "Truncated $Product icon."
                Assert-True ([Text.Encoding]::ASCII.GetString($Bytes, $Offset + 1, 3) -ceq 'PNG') "Expected PNG frames in $Product icon."
                $Sizes[$Size] = $true
            }
            foreach ($Size in 16,20,24,28,32,40,48,64,96,128,192,256) {
                Assert-True ($Sizes.ContainsKey($Size)) "Missing $Size px $Product icon."
            }
        }
        Assert-True ($Hashes.birdesk -ne $Hashes.smartassist) 'The two products must use different icons.'
        foreach ($Path in 'res/icon.ico','res/tray-icon.ico','flutter/windows/runner/resources/app_icon.ico') {
            Assert-True ((Get-BirdeskSha256 (Join-Path $Repository "clients/native/$Path")) -eq $Hashes.birdesk) "Stale Birdesk asset $Path."
        }
        $Resource = Get-Content -LiteralPath (Join-Path $Repository 'smartassist/desktop-win/SmartAssist.rc') -Raw
        $Builder = Get-Content -LiteralPath (Join-Path $Repository 'scripts/build-server.ps1') -Raw
        Assert-True ($Resource -match 'IDI_SMARTASSIST\s+ICON\s+"smartassist\.ico"') 'Wrong SmartAssist desktop icon.'
        Assert-True ($Builder.Contains('branding/smartassist.ico')) 'Missing SmartAssist setup icon.'
    }
    Run-Test 'Easyfatt uses approved Windows libraries for file selection and XML validation' {
        $Builder = Get-Content -LiteralPath (Join-Path $Repository 'scripts/build-server.ps1') -Raw
        $Picker = Get-Content -LiteralPath (Join-Path $Repository 'smartassist/desktop-win/easyfatt.h') -Raw
        $SystemNames = [regex]::Match($Builder, '(?s)\$SystemNames\s*=\s*@\((.*?)\)').Groups[1].Value
        $Imports = [regex]::Matches($Picker, '#pragma\s+comment\(lib,\s*"([a-z0-9]+)\.lib"\)')
        Assert-True ($Imports.Count -gt 0) 'No Easyfatt library imports found.'
        foreach ($Import in $Imports) {
            $Dll = $Import.Groups[1].Value + '.dll'
            Assert-True ($SystemNames.Contains("'$Dll'")) "Missing Windows dependency for Easyfatt: $Dll"
        }
    }
    Run-Test 'Inno Setup invokes 64-bit PowerShell without WOW64 redirection and sets branded icon' {
        $IssPath = Join-Path $Repository 'infra/deploy/windows/setup-common.iss'
        $IssText = Get-Content -LiteralPath $IssPath -Raw
        $HelperMatch = [regex]::Match($IssText, "(?ms)function\s+ExecPowerShell64\b.*?\r?\nend;")
        Assert-True $HelperMatch.Success 'Missing ExecPowerShell64 helper in setup-common.iss.'
        Assert-True ($HelperMatch.Value.Contains('EnableFsRedirection(False)')) 'ExecPowerShell64 does not disable WOW64 FS redirection.'
        $OutsideHelper = $IssText.Replace($HelperMatch.Value, '')
        Assert-True (-not ($OutsideHelper -match "Exec\(\s*ExpandConstant\(\s*'\{sys\}\\WindowsPowerShell")) 'Found direct PowerShell Exec bypassing ExecPowerShell64.'
        Assert-True ($IssText.Contains('SetupIconFile={#PayloadDir}\smartassist.ico')) 'Missing branded SetupIconFile.'
        Assert-True ($IssText.Contains('Name: "{autodesktop}\SmartAssist"') -and $IssText.Contains('Filename: "{app}\SmartAssist.exe"')) 'Missing SmartAssist.exe desktop launcher.'
        $RunSection = [regex]::Match($IssText, "(?ms)\[Run\].*?(?=\r?\n\[)")
        Assert-True $RunSection.Success 'Missing [Run] section.'
        foreach ($Line in ($RunSection.Value -split "\r?\n")) {
            if ($Line -match 'powershell\.exe') {
                Assert-True ($Line -match '\b64bit\b') "PowerShell [Run] entry missing 64bit flag: $Line"
            }
        }
    }
    Run-Test 'manage-native.ps1 resolves $PSScriptRoot safely when invoked via -File and supports Restart and wizard setup' {
        $MgrPath = Join-Path $Repository 'infra/deploy/windows/manage-native.ps1'
        $MgrText = Get-Content -LiteralPath $MgrPath -Raw
        Assert-True (-not ($MgrText -match 'param\([^)]*\$AppDir\s*=\s*\$PSScriptRoot')) 'manage-native.ps1 must not use $PSScriptRoot as a param default.'
        Assert-True ($MgrText.Contains('if (-not $AppDir) { $AppDir = $PSScriptRoot }')) 'manage-native.ps1 missing $AppDir fallback.'
        Assert-True ($MgrText.Contains("'Restart'") -and $MgrText.Contains("'--wizard-setup'")) 'manage-native.ps1 missing Restart action or --wizard-setup initialization.'
        $IssText = Get-Content -LiteralPath (Join-Path $Repository 'infra/deploy/windows/setup-common.iss') -Raw
        Assert-True (([regex]::Matches($IssText, '-AppDir')).Count -ge 2) 'setup-common.iss must pass -AppDir explicitly.'
        if ([Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT) {
            $Ps64 = Join-Path ([Environment]::GetFolderPath('System')) 'WindowsPowerShell\v1.0\powershell.exe'
            $Psi = [Diagnostics.ProcessStartInfo]::new($Ps64, "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$MgrPath`" -Action Status -Profile store")
            $Psi.RedirectStandardOutput = $true
            $Psi.RedirectStandardError = $true
            $Psi.UseShellExecute = $false
            $Psi.CreateNoWindow = $true
            $Proc = [Diagnostics.Process]::Start($Psi)
            try {
                $OutText = $Proc.StandardOutput.ReadToEnd() + "`n" + $Proc.StandardError.ReadToEnd()
                $Proc.WaitForExit()
            } finally { $Proc.Dispose() }
            Assert-True (-not ($OutText.Contains('ParameterArgumentValidationErrorEmptyStringNotAllowed'))) "manage-native.ps1 failed binding empty -Path: $OutText"
        }
    }
    Write-Output "Windows pure validation tests: $Passed passed. No Windows SCM/Inno/native binary execution is claimed."
} finally {
    if (Test-Path -LiteralPath $Temporary) { Remove-Item -LiteralPath $Temporary -Recurse -Force }
}
