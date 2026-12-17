# SPDX-License-Identifier: MIT
# Install-time and administrative Windows SCM management. Never delete shop data.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Configure','Start','Stop','Restart','Status','UninstallService')][string]$Action,
    [ValidateSet('store','monolith','relay')][string]$Profile = 'store',
    [ValidateSet('standalone','network')][string]$StoreMode = 'standalone',
    [string]$PublicUrl = '',
    [string]$RelayHost = '',
    [string]$ImportZip = '',
    [string]$AppDir = '',
    [switch]$ShowErrors,
    [switch]$RequireStandalone
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (-not $AppDir) { $AppDir = $PSScriptRoot }
. (Join-Path $PSScriptRoot 'native-common.ps1')
$Utf8 = [Text.UTF8Encoding]::new($false)
$ServiceName = if ($Profile -eq 'store') { 'BirdeskStore' } else { 'BirdeskServer' }
$DataParent = Join-Path ([Environment]::GetFolderPath('CommonApplicationData')) 'Birdesk'
$DataDir = Join-Path $DataParent $Profile
$Wrapper = Join-Path $AppDir 'BirdeskService.exe'
$ServiceXml = Join-Path $AppDir 'BirdeskService.xml'
$InstallRecord = Join-Path $AppDir 'installation.json'
$SetupLog = $null

function Assert-Administrator {
    $Identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $Principal = [Security.Principal.WindowsPrincipal]::new($Identity)
    if (-not $Principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run this administrative command in an elevated PowerShell window.'
    }
}

function Protect-BirdeskDirectory([string]$Path, [switch]$ParentOnly, [switch]$Preparation) {
    $null = Assert-BirdeskNoReparsePath $Path
    $null = [IO.Directory]::CreateDirectory($Path)
    $Security = [Security.AccessControl.DirectorySecurity]::new()
    $Security.SetAccessRuleProtection($true, $false)
    $Admins = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-544')
    $Security.SetOwner($Admins)
    $Inheritance = [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'
    foreach ($Sid in @('S-1-5-18', 'S-1-5-32-544', 'S-1-5-19')) {
        if ($Preparation -and $Sid -eq 'S-1-5-19') { continue }
        $Rights = if ($Sid -eq 'S-1-5-19') {
            if ($ParentOnly) { [Security.AccessControl.FileSystemRights]::ReadAndExecute } else { [Security.AccessControl.FileSystemRights]::Modify }
        } else { [Security.AccessControl.FileSystemRights]::FullControl }
        $Rule = [Security.AccessControl.FileSystemAccessRule]::new(
            [Security.Principal.SecurityIdentifier]::new($Sid), $Rights, $Inheritance,
            [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow)
        $Security.AddAccessRule($Rule)
    }
    Set-Acl -LiteralPath $Path -AclObject $Security
}

function Assert-NoMachineApplicationOverrides {
    foreach ($Key in [Environment]::GetEnvironmentVariables('Machine').Keys) {
        if ([string]$Key -like 'BIRDESK_*') {
            throw 'Machine-wide BIRDESK_* variables override private service configuration. Remove them before configuring/starting these services; no values were displayed.'
        }
    }
}

function Invoke-BirdeskProcess([string]$Executable, [string[]]$Arguments, [hashtable]$Environment = @{}, [switch]$Capture) {
    $Info = [Diagnostics.ProcessStartInfo]::new()
    $Info.FileName = $Executable
    $Info.Arguments = (($Arguments | ForEach-Object { ConvertTo-BirdeskProcessArgument $_ }) -join ' ')
    $Info.WorkingDirectory = $AppDir
    $Info.UseShellExecute = $false
    $Info.CreateNoWindow = $true
    $Info.RedirectStandardOutput = $true
    $Info.RedirectStandardError = $true
    # Ambient application settings must never replace a newly generated key or
    # redirect a setup/import command into another installation's database.
    foreach ($Key in @($Info.EnvironmentVariables.Keys)) {
        if ($Key -like 'BIRDESK_*') { $Info.EnvironmentVariables.Remove($Key) }
    }
    foreach ($Key in $Environment.Keys) { $Info.EnvironmentVariables[$Key] = [string]$Environment[$Key] }
    $Process = [Diagnostics.Process]::new()
    $Process.StartInfo = $Info
    try {
        $null = $Process.Start()
        $OutTask = $Process.StandardOutput.ReadToEndAsync()
        $ErrTask = $Process.StandardError.ReadToEndAsync()
        $Process.WaitForExit()
        $OutText = $OutTask.GetAwaiter().GetResult()
        $ErrText = $ErrTask.GetAwaiter().GetResult()
        if ($SetupLog) {
            [IO.File]::AppendAllText($SetupLog, "`r`n[$([IO.Path]::GetFileName($Executable)) exit=$($Process.ExitCode)]`r`n$OutText`r`n$ErrText", $Utf8)
        }
        if ($Process.ExitCode -ne 0) { throw "$([IO.Path]::GetFileName($Executable)) failed (exit $($Process.ExitCode)); inspect the protected setup log." }
        if ($Capture) { return $OutText }
    } finally { $Process.Dispose() }
}

function Get-OwnedService {
    $Service = Get-CimInstance Win32_Service -Filter "Name='$ServiceName'" -ErrorAction Stop
    if ($null -ne $Service) {
        $Registered = $Service.PathName.Trim().Trim('"')
        if (-not [string]::Equals([IO.Path]::GetFullPath($Registered), [IO.Path]::GetFullPath($Wrapper), [StringComparison]::OrdinalIgnoreCase)) {
            throw 'A service with this name belongs to a different application path; it was not changed.'
        }
        if ($Service.StartName -notin @('NT AUTHORITY\LocalService', 'NT AUTHORITY\Local Service')) {
            throw 'The existing service has an unexpected account; review its configuration before continuing.'
        }
    }
    return $Service
}

function Stop-OwnedService {
    $Existing = Get-OwnedService
    if ($null -eq $Existing -or $Existing.State -eq 'Stopped') { return }
    Stop-Service -Name $ServiceName -ErrorAction Stop
    $Control = Get-Service -Name $ServiceName
    $Control.WaitForStatus([ServiceProcess.ServiceControllerStatus]::Stopped, [TimeSpan]::FromSeconds(70))
}

function Wait-ApplicationReady($RelayConfig) {
    $Deadline = [DateTime]::UtcNow.AddSeconds(60)
    do {
        try {
            if ($Profile -eq 'relay') {
                foreach ($Port in @($RelayConfig.RendezvousPort, $RelayConfig.RelayPort)) {
                    $Client = [Net.Sockets.TcpClient]::new()
                    try {
                        if (-not $Client.ConnectAsync('127.0.0.1', $Port).Wait(2000) -or -not $Client.Connected) { throw 'Relay listener not ready.' }
                    } finally { $Client.Dispose() }
                }
                return
            }
            $Port = if ($Profile -eq 'store') { 8095 } else { 8090 }
            $Origin = [Uri]::new($PublicUrl)
            $Response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/readyz" -Headers @{Host = $Origin.Authority} -UseBasicParsing -TimeoutSec 2
            if ($Response.StatusCode -eq 200 -and ($Response.Content | ConvertFrom-Json).ready -eq $true) { return }
        } catch { }
        Start-Sleep -Seconds 1
    } while ([DateTime]::UtcNow -lt $Deadline)
    Stop-OwnedService
    throw 'Application readiness did not succeed within 60 seconds. Service stopped; inspect its protected logs.'
}

function Assert-Payload {
    $Manifest = Get-Content -LiteralPath (Join-Path $AppDir 'runtime-manifest.json') -Raw | ConvertFrom-Json
    if ($Manifest.schema -ne 1 -or $Manifest.type -ne 'birdesk-windows-runtime' -or $Manifest.architecture -ne 'x86_64') {
        throw 'Unsupported Windows runtime manifest.'
    }
    foreach ($Entry in $Manifest.files.PSObject.Properties) {
        if ($Entry.Name -notmatch '^[A-Za-z0-9._/-]+$' -or $Entry.Name -match '(^|/)\.\.(/|$)' -or $Entry.Name.StartsWith('/')) {
            throw 'Unsafe runtime manifest path.'
        }
        $Path = Join-Path $AppDir $Entry.Name
        $null = Assert-BirdeskNoReparsePath $Path
        if ((Get-BirdeskSha256 $Path) -cne $Entry.Value) { throw "Installed runtime checksum mismatch: $($Entry.Name)" }
    }
    if ((Get-BirdeskSha256 $Wrapper) -cne 'b5066b7bbdfba1293e5d15cda3caaea88fbeab35bd5b38c41c913d492aadfc4f') {
        throw 'The service wrapper does not match the reviewed WinSW release.'
    }
}

function Verify-ImportedCounts([string]$Directory, $Manifest) {
    $EnvironmentFile = Join-Path $Directory $(if ($Profile -eq 'store') { 'store.env' } else { 'birdesk.env' })
    $Values = Read-BirdeskEnvironment $EnvironmentFile
    $Key = $Values['BIRDESK_SECRET_KEY']
    $KeyPath = Join-Path $Directory ('.proof-key-' + [Guid]::NewGuid().ToString('N'))
    try {
        if ($Key -cmatch '^[a-fA-F0-9]{64}$') {
            $KeyBytes = New-Object byte[] 32
            for ($Index = 0; $Index -lt 32; $Index++) { $KeyBytes[$Index] = [Convert]::ToByte($Key.Substring($Index * 2, 2), 16) }
            [IO.File]::WriteAllBytes($KeyPath, $KeyBytes)
            [Array]::Clear($KeyBytes, 0, $KeyBytes.Length)
        } else {
            if ([Convert]::FromBase64String($Key).Length -ne 32) { throw 'Invalid generated data key.' }
            [IO.File]::WriteAllText($KeyPath, $Key, $Utf8)
        }
        $Raw = Invoke-BirdeskProcess (Join-Path $AppDir 'smartassist-tool.exe') @('proof', (Join-Path $Directory 'smartassist.sqlite3')) @{BIRDESK_DATA_KEY_FILE = $KeyPath} -Capture
        $Proof = $Raw | ConvertFrom-Json
        foreach ($Table in @('customers', 'repairs', 'shop_config')) {
            if ($Proof.$Table.rows -ne $Manifest.tables.$Table) { throw "Imported table count mismatch: $Table. Service remains stopped." }
        }
        [IO.File]::WriteAllText((Join-Path $Directory 'import-verification.json'), ($Proof | ConvertTo-Json -Depth 8), $Utf8)
    } finally {
        $Key = $null
        if (Test-Path -LiteralPath $KeyPath) { Remove-Item -LiteralPath $KeyPath -Force }
    }
}

try {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitProcess) {
        throw 'This manager requires Windows x64 and 64-bit PowerShell.'
    }
    if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString() -ne 'X64') { throw 'Only native Windows x64 is supported.' }
    $Framework = Get-ItemPropertyValue 'HKLM:\SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full' -Name Release
    if ($Framework -lt 528040) { throw 'Install .NET Framework 4.8 and current Windows security updates first.' }
    Assert-Administrator
    $AppDir = Assert-BirdeskNoReparsePath $AppDir
    $ExpectedAppDir = Join-Path ([Environment]::GetFolderPath('ProgramFiles')) $(if ($Profile -eq 'store') { 'Birdesk\SmartAssist' } else { 'Birdesk\Server' })
    if (-not [string]::Equals($AppDir.TrimEnd('\'), $ExpectedAppDir, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Install the product in its fixed Program Files directory using the official setup. Custom/user-writable application paths are refused.'
    }
    if (Test-Path -LiteralPath $InstallRecord) {
        $Record = Get-Content -LiteralPath $InstallRecord -Raw | ConvertFrom-Json
        if ($Record.schema -ne 1 -or $Record.profile -notin @('store','monolith','relay')) { throw 'Invalid existing installation record.' }
        if (($Profile -eq 'store') -ne ($Record.profile -eq 'store')) { throw 'This directory belongs to another product.' }
        if ($Action -eq 'Configure' -and $Profile -ne $Record.profile) { throw 'Changing monolith/relay in place is refused; use a separate data directory and migration plan.' }
        $Profile = $Record.profile
        $StoreMode = $Record.store_mode
        $PublicUrl = $Record.public_url
        $DataDir = Join-Path $DataParent $Profile
    }
    $null = Assert-BirdeskNoReparsePath $DataDir
    if ($RequireStandalone) {
        Assert-BirdeskStandaloneStart $Action $Profile $StoreMode $PublicUrl $DataDir
    }
    $RelayConfig = $null
    if ($Profile -eq 'relay' -and $Action -in @('Start','Restart')) {
        # A conflicting directory must not stop or start a service on another identity.
        $RelayConfig = Get-BirdeskRelayConfig $DataDir
    }
    switch ($Action) {
        'Status' {
            $Existing = Get-OwnedService
            if ($null -eq $Existing) { Write-Output 'Not installed' } else { Write-Output "$ServiceName : $($Existing.State)" }
        }
        'Stop' { Stop-OwnedService; Write-Output 'Service stopped; data preserved.' }
        'UninstallService' {
            Stop-OwnedService
            if ($null -ne (Get-OwnedService)) { Invoke-BirdeskProcess $Wrapper @('uninstall') }
            Write-Output 'Service removed. Persistent data and configuration have been preserved.'
        }
        'Start' {
            Assert-NoMachineApplicationOverrides
            Assert-Payload
            if (-not (Test-Path -LiteralPath $InstallRecord) -or -not (Test-Path -LiteralPath (Join-Path $DataDir 'installation-ready.json'))) {
                throw 'Configuration/import has not completed; the service will not start.'
            }
            $null = Get-OwnedService
            Start-Service -Name $ServiceName
            $Control = Get-Service -Name $ServiceName
            $Control.WaitForStatus([ServiceProcess.ServiceControllerStatus]::Running, [TimeSpan]::FromSeconds(60))
            Wait-ApplicationReady $RelayConfig
            Write-Output 'Windows service is running. Complete the HTTPS/firewall and application acceptance checks in README.md.'
        }
        'Restart' {
            Assert-NoMachineApplicationOverrides
            Assert-Payload
            if (-not (Test-Path -LiteralPath $InstallRecord) -or -not (Test-Path -LiteralPath (Join-Path $DataDir 'installation-ready.json'))) {
                throw 'Configuration/import has not completed; the service will not start.'
            }
            Stop-OwnedService
            $null = Get-OwnedService
            Start-Service -Name $ServiceName
            $Control = Get-Service -Name $ServiceName
            $Control.WaitForStatus([ServiceProcess.ServiceControllerStatus]::Running, [TimeSpan]::FromSeconds(60))
            Wait-ApplicationReady $RelayConfig
            Write-Output 'Windows service restarted cleanly.'
        }
        'Configure' {
            Assert-NoMachineApplicationOverrides
            Assert-Payload
            $Existing = Get-OwnedService
            if ($null -ne $Existing -and $Existing.State -ne 'Stopped') { throw 'Stop the installed service before an update.' }
            Protect-BirdeskDirectory $DataParent -ParentOnly
            if ($Profile -eq 'relay') {
                if ($ImportZip) { throw 'The relay profile has no shop database and does not accept a data ZIP.' }
                if (-not (Test-Path -LiteralPath $DataDir)) { $RelayHost = Assert-BirdeskRelayHost $RelayHost }
                $PublicUrl = ''
            } elseif ($Profile -eq 'store' -and $StoreMode -eq 'standalone') {
                $PublicUrl = 'http://127.0.0.1:8095'
            } elseif (-not (Test-Path -LiteralPath $DataDir)) {
                $PublicUrl = Assert-BirdeskPublicOrigin $PublicUrl
            }
            $Fresh = -not (Test-Path -LiteralPath $DataDir)
            if (-not $Fresh) {
                if ($ImportZip) { throw 'Import requires a new installation. Existing customer data was not overwritten.' }
                if (-not (Test-Path -LiteralPath (Join-Path $DataDir 'installation-ready.json'))) {
                    throw 'An existing or incomplete data directory requires manual review; no database or key was replaced.'
                }
                $ReadyRecord = Get-Content -LiteralPath (Join-Path $DataDir 'installation-ready.json') -Raw | ConvertFrom-Json
                if ($ReadyRecord.schema -ne 1 -or $ReadyRecord.profile -ne $Profile) { throw 'The preserved data belongs to another or incomplete installation.' }
                $EnvironmentPath = Join-Path $DataDir $(if ($Profile -eq 'store') { 'store.env' } elseif ($Profile -eq 'relay') { 'vps.env' } else { 'birdesk.env' })
                $Preserved = Read-BirdeskEnvironment $EnvironmentPath
                if ($Profile -eq 'store') {
                    $StoreMode = $Preserved['BIRDESK_STORE_MODE']
                    $PublicUrl = $Preserved['BIRDESK_PUBLIC_URL']
                    if ($StoreMode -notin @('standalone','network')) { throw 'Invalid preserved Store mode.' }
                    if ($StoreMode -eq 'standalone' -and $PublicUrl -ne 'http://127.0.0.1:8095') { throw 'Review the custom standalone bind/origin before reinstalling with this installer.' }
                    if ($StoreMode -eq 'network') { $PublicUrl = Assert-BirdeskPublicOrigin $PublicUrl }
                } elseif ($Profile -eq 'monolith') {
                    $PublicUrl = Assert-BirdeskPublicOrigin $Preserved['BIRDESK_PUBLIC_URL']
                } else {
                    $RelayHost = (Get-BirdeskRelayConfig $DataDir).HostName
                }
                Protect-BirdeskDirectory $DataDir
            } else {
                $Staging = Join-Path $DataParent ('.install-' + $Profile + '-' + [Guid]::NewGuid().ToString('N'))
                Protect-BirdeskDirectory $Staging -Preparation
                $SetupLog = Join-Path $Staging 'setup.log'
                try {
                    $Imported = $null
                    if ($ImportZip) { $Imported = Expand-BirdeskImportZip $ImportZip (Join-Path $Staging 'verified-import') }
                    if ($Profile -eq 'store') {
                        $Environment = @{
                            BIRDESK_PUBLIC_URL = $PublicUrl
                            BIRDESK_HTTP_BIND = '127.0.0.1:8095'
                            BIRDESK_STORE_MODE = $StoreMode
                            BIRDESK_COOKIE_SECURE = $(if ($StoreMode -eq 'network') { 'true' } else { 'false' })
                            BIRDESK_REQUIRE_MFA = $(if ($StoreMode -eq 'network') { 'true' } else { 'false' })
                        }
                        $Binary = Join-Path $AppDir 'smartassist-store.exe'
                        if ($null -ne $Imported) { Invoke-BirdeskProcess $Binary @('import-legacy', $Staging, $Imported.Database) $Environment }
                        $InitCommand = if ($StoreMode -eq 'network') { 'init-network' } else { 'init-standalone' }
                        Invoke-BirdeskProcess $Binary @($InitCommand, $Staging, '--bind', '127.0.0.1:8095', '--public-url', $PublicUrl, '--wizard-setup') $Environment
                        # Persists effective MFA/origin even when import created store.env first.
                        Invoke-BirdeskProcess $Binary @('mode', $Staging, $StoreMode, '--bind', '127.0.0.1:8095', '--public-url', $PublicUrl) $Environment
                    } else {
                        $Binary = Join-Path $AppDir 'birdesk-server.exe'
                        if ($Profile -eq 'relay') {
                            Invoke-BirdeskProcess $Binary @('relay-init', $Staging, $RelayHost)
                        } else {
                            Invoke-BirdeskProcess $Binary @('init', $Staging, $PublicUrl)
                            if ($null -ne $Imported) {
                                Invoke-BirdeskProcess $Binary @('import-smartassist', $Imported.Database) @{BIRDESK_ENV_FILE = (Join-Path $Staging 'birdesk.env')}
                            }
                        }
                    }
                    if ($null -ne $Imported) {
                        Verify-ImportedCounts $Staging $Imported.Manifest
                        Remove-Item -LiteralPath (Join-Path $Staging 'verified-import') -Recurse -Force
                    }
                    if ($Profile -ne 'store') {
                        $EnvPath = Join-Path $Staging $(if ($Profile -eq 'relay') { 'vps.env' } else { 'birdesk.env' })
                        $Lines = [IO.File]::ReadAllLines($EnvPath) | ForEach-Object {
                            if ($_.StartsWith('BIRDESK_DATA_DIR=')) { 'BIRDESK_DATA_DIR=' + $DataDir } else { $_ }
                        }
                        [IO.File]::WriteAllLines($EnvPath, $Lines, $Utf8)
                    }
                    $Ready = @{schema = 1; profile = $Profile; store_mode = $StoreMode; public_url = $PublicUrl; imported = ($null -ne $Imported); prepared_at = [DateTime]::UtcNow.ToString('o')}
                    [IO.File]::WriteAllText((Join-Path $Staging 'installation-ready.json'), ($Ready | ConvertTo-Json), $Utf8)
                    Protect-BirdeskDirectory $Staging
                    [IO.Directory]::Move($Staging, $DataDir)
                    $SetupLog = Join-Path $DataDir 'setup.log'
                } catch {
                    # Preserve a failed staging directory privately for diagnosis;
                    # it is never registered as an operational service directory.
                    throw "Initialization/import failed. Service remains stopped. Protected diagnostic directory: $Staging. $($_.Exception.Message)"
                }
            }
            if ($Profile -eq 'relay') {
                Export-BirdeskRelayProfile -DataDir $DataDir -AppDir $AppDir
            }
            $Xml = New-BirdeskServiceXml $ServiceName $Profile $AppDir $DataDir
            $Xml.Save($ServiceXml)
            if ($null -eq $Existing) { Invoke-BirdeskProcess $Wrapper @('install') }
            $Record = @{schema = 1; profile = $Profile; store_mode = $StoreMode; public_url = $PublicUrl; data_dir = $DataDir; service = $ServiceName}
            [IO.File]::WriteAllText($InstallRecord, ($Record | ConvertTo-Json), $Utf8)
            $LaunchUrl = if ($Profile -eq 'store') { $PublicUrl + '/smartassist/' } elseif ($Profile -eq 'monolith') { $PublicUrl + '/' } else { '' }
            [IO.File]::WriteAllText((Join-Path $AppDir 'launch.json'), (@{url = $LaunchUrl} | ConvertTo-Json), $Utf8)
            if ($Profile -eq 'store') {
                Remove-Item -LiteralPath (Join-Path $AppDir 'FIRST-ACCESS.txt') -Force -ErrorAction SilentlyContinue
                Write-Output 'SmartAssist configured cleanly; launch SmartAssist.exe to complete shop setup.'
            } elseif ($Profile -eq 'relay') {
                Remove-Item -LiteralPath (Join-Path $AppDir 'FIRST-ACCESS.txt') -Force -ErrorAction SilentlyContinue
                Write-Output 'Relay configured. The service remains stopped. Public profile: Birdesk-Server.birdesk.json.'
            } else {
                $Credentials = Join-Path $DataDir 'birdesk.env'
                $Instructions = "Configurazione completata / Configuration completed.`r`nService: $ServiceName`r`nData: $DataDir`r`nURL: $LaunchUrl`r`nFirst administrator credentials (open as administrator): $Credentials`r`nChange the initial password and enroll MFA. Keep keys/configuration with backups.`r`nHTTPS ingress and firewall configuration are required before LAN/Internet use; see README.md.`r`nThe service has not been started by this configuration command.`r`n"
                [IO.File]::WriteAllText((Join-Path $AppDir 'FIRST-ACCESS.txt'), $Instructions, $Utf8)
                Write-Output "Configuration complete; service stopped. Read $(Join-Path $AppDir 'FIRST-ACCESS.txt')."
            }
        }
    }
} catch {
    if ($ShowErrors) {
        Add-Type -AssemblyName System.Windows.Forms
        $null = [Windows.Forms.MessageBox]::Show($_.Exception.Message, 'Birdesk', [Windows.Forms.MessageBoxButtons]::OK, [Windows.Forms.MessageBoxIcon]::Error)
    }
    Write-Error $_.Exception.Message -ErrorAction Continue
    exit 1
}
