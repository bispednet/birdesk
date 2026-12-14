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
        foreach ($Bad in @('https://relay.example.com','relay.example.com:21117','bad host','host%PATH%')) { Assert-Rejected { Assert-BirdeskRelayHost $Bad } }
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
        Assert-True ($Post -match '(?s)ssPostInstall.*ConfigureFailed.*if IsStandalone and \(\(not WizardSilent\) or StartExistingStore\).*GetManagerParameters\(''Start''\).* -RequireStandalone.*ExecPowerShell64.*ResultCode <> 0.*StartError :=.*Exit;.*Configured := True;') 'The standalone service must start and pass readiness before the app can be launched.'
        Assert-True ($Run -match 'SmartAssist\.exe.*postinstall skipifsilent.*Check: CanOpenWorkspace') 'The desktop launch must wait for successful installation.'
        foreach ($Line in ($Run -split '\r?\n')) {
            if ($Line.Contains('GetStartParameters')) {
                Assert-True ($Line -match 'postinstall skipifsilent.*unchecked; Check: CanStartNetworkOrServer') 'Only opt-in LAN/server service starts may use [Run].'
            }
        }
        Assert-True ($IssText.Contains('if Configured then Result := 0 else Result := 1;')) 'Failed startup must return a nonzero setup exit code.'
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
