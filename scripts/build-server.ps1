# SPDX-License-Identifier: MIT
# Build Windows Store/server installers from locked source. Does not deploy.
[CmdletBinding()]
param(
    [ValidateSet('Production','Development')][string]$Mode = 'Production',
    [ValidateSet('All','Store','Server')][string]$Product = 'All',
    [string]$Output = '',
    [string]$TechnicianPath = '',
    [string]$TechnicianSha256 = '',
    [ValidateRange(1,64)][int]$Jobs = 4,
    [ValidatePattern('^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$')][string]$DevelopmentLabel,
    [switch]$Check,
    [switch]$Offline,
    [switch]$AllowHostedCiBuild,
    [string]$TechnicianVersion = ''
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$Repo = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'signing-common.ps1')
. (Join-Path $PSScriptRoot 'windows-version.ps1')
$Rust = '1.100.1'
$Target = 'x86_64-pc-windows-msvc'
$Version = (Get-Content (Join-Path $Repo 'package.json') -Raw | ConvertFrom-Json).version
if ($DevelopmentLabel -and $Mode -ne 'Development') { throw 'Development labels are only supported on development packages.' }
if ($Version -notmatch '^\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?$') { throw 'Unsupported source version format.' }
if (-not $Output) { $Output = Join-Path $Repo 'dist/windows' }
$Output = [IO.Path]::GetFullPath($Output)
$Windows = [Environment]::OSVersion.Platform -eq [PlatformID]::Win32NT
$Problems = [Collections.Generic.List[string]]::new()
$Inno = $null
$OriginalEnvironment = [Environment]::GetEnvironmentVariables('Process')
$ChangedVariables = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$Signer = $null
$BuildLock = $null
$OutputLock = $null
$Staging = $null

function Set-BuildEnvironment([string]$Name, $Value) {
    $null = $ChangedVariables.Add($Name)
    Set-BirdeskProcessVariable $Name $Value
}

function Invoke-Checked([string]$Executable, [string[]]$Arguments) {
    # The version macros below use the original Windows quoting convention.
    # Limit legacy argument processing to MSVC and the resource compiler.
    if ($Executable -in @('rc.exe','cl.exe')) { $PSNativeCommandArgumentPassing = 'Legacy' }
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$([IO.Path]::GetFileName($Executable)) failed (exit $LASTEXITCODE)." }
}

function Get-Hash([string]$Path) { return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

function Sign-OwnFile([string]$Path) {
    Invoke-BirdeskSignFile $Path $Signer
}

# Store-only releases keep the server in a separate local directory, outside
# the public three-product catalogue and outside the installed Store runtime.
function Save-BirdeskStandaloneServer([string]$Staging, [string]$Output, $Artifact, [string]$Version, [string]$Mode) {
    $Folder = Join-Path $Staging 'standalone-server'
    $Source = Join-Path $Staging $Artifact.file
    if ($Artifact.product -cne 'server' -or $Artifact.data_included -ne $false -or
        $Artifact.signed -ne ($Mode -eq 'Production') -or
        (Get-Hash $Source) -cne $Artifact.sha256) { throw 'Unexpected standalone server installer.' }
    $null = New-Item -ItemType Directory -Path $Folder
    [IO.File]::Move($Source, (Join-Path $Folder $Artifact.file))
    $Utf8 = [Text.UTF8Encoding]::new($false)
    [IO.File]::WriteAllText((Join-Path $Folder 'SHA256SUMS'), ($Artifact.sha256 + ' *' + $Artifact.file + "`n"), $Utf8)
    $Record = @{source_version = $Version; artifacts = @($Artifact)}
    [IO.File]::WriteAllText((Join-Path $Folder "artifacts-$Version-Server-$Mode.json"), ($Record | ConvertTo-Json -Depth 10), $Utf8)
    [IO.Directory]::Move($Folder, (Join-Path $Output 'server'))
}

function Set-PackagedServiceHash([string]$ScriptPath, [string]$OriginalHash, [string]$PackagedHash) {
    # Pin the *exact* timestamped wrapper in this copy of the installer script.
    # Never change the upstream hash in source or accept a hash from an installed manifest.
    $Script = [IO.File]::ReadAllText($ScriptPath)
    if ($OriginalHash -cnotmatch '^[a-f0-9]{64}$' -or $PackagedHash -cnotmatch '^[a-f0-9]{64}$' -or
        $PackagedHash -ceq $OriginalHash -or [regex]::Matches($Script, "'$OriginalHash'").Count -ne 1) {
        throw 'Cannot bind the service installer to the signed WinSW copy.'
    }
    [IO.File]::WriteAllText($ScriptPath, $Script.Replace("'$OriginalHash'", "'$PackagedHash'"), [Text.UTF8Encoding]::new($true))
}

function Assert-NativePe64([string]$Path) {
    $Stream = [IO.File]::OpenRead($Path)
    $Reader = [IO.BinaryReader]::new($Stream)
    try {
        if ($Reader.ReadUInt16() -ne 0x5A4D) { throw 'Native binary is not a PE executable.' }
        $Stream.Position = 0x3C
        $Offset = $Reader.ReadUInt32()
        if ($Offset + 26 -gt $Stream.Length) { throw 'Invalid PE offset.' }
        $Stream.Position = $Offset
        if ($Reader.ReadUInt32() -ne 0x00004550 -or $Reader.ReadUInt16() -ne 0x8664) { throw 'Native binary is not Windows AMD64.' }
        $Stream.Position = $Offset + 24
        if ($Reader.ReadUInt16() -ne 0x20B) { throw 'Native binary is not PE32+.' }
    } finally { $Reader.Dispose(); $Stream.Dispose() }
}

function Get-IntegratedTechnician([string]$Path, [string]$Sha256, [string]$ClientVersion, [string]$BuildMode, [string]$PinnedVersion = '', [string]$AzureSignTool = '') {
    if (-not $Path -or $Sha256 -cnotmatch '^[a-f0-9]{64}$') {
        throw 'Bundling Technician requires both its path and the SHA-256 from the client build.'
    }
    # A Store-only preview can reuse the previously published Technician portable.
    # Preserve the client's actual version, filename and digest in the inventory.
    if ($PinnedVersion) {
        if ($BuildMode -ne 'Development' -or $ClientVersion.Contains('+') -or
            $PinnedVersion -cnotmatch '\A\d+\.\d+\.\d+(?:-rc\.\d+)?\z') {
            throw 'An explicit Technician version requires an unlabelled preview build and a release or rc version.'
        }
        $ClientVersion = $PinnedVersion
    }
    $Signed = $BuildMode -eq 'Production'
    $Suffix = if ($Signed) { 'release-candidate' } else { 'UNSIGNED-DEVELOPMENT' }
    $ExpectedName = "birdesk-technician-$ClientVersion-windows-x64-$Suffix.exe"
    $File = Get-Item -LiteralPath $Path -Force
    if ($File.Name -cne $ExpectedName -or $File.PSIsContainer -or ($File.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Expected the regular Technician portable executable for this suite version and mode.'
    }
    $Record = Get-Content -LiteralPath (Join-Path $File.DirectoryName 'artifact.json') -Raw | ConvertFrom-Json
    if ($Record.edition -cne 'technician' -or $Record.file -cne $ExpectedName -or
        $Record.signed -isnot [bool] -or $Record.signed -ne $Signed -or
        $Record.native_features.Split(',') -contains 'birdesk-lite' -or
        $Record.sha256 -cne $Sha256 -or (Get-Hash $File.FullName) -cne $Sha256) {
        throw 'The Technician portable differs from its build record or the requested digest.'
    }
    Assert-NativePe64 $File.FullName
    # A pinned historical preview may still carry the old engine resources.
    if (-not $PinnedVersion) { Assert-BirdeskWindowsVersion $File.FullName $ClientVersion }
    $ExpectedStatus = if ($Signed) { 'Valid' } else { 'NotSigned' }
    if ((Get-AuthenticodeSignature -LiteralPath $File.FullName).Status -ne $ExpectedStatus) {
        throw 'Unexpected Authenticode status for the integrated Technician.'
    }
    if ($Signed -and $AzureSignTool) {
        Assert-BirdeskAzureSignature -Path $File.FullName -SignTool $AzureSignTool
    }
    return @{edition='technician'; version=$ClientVersion; signed=$Signed; sha256=$Sha256; source_file=$ExpectedName}
}

function Inspect-NativeExecutable([string]$Path) {
    Assert-NativePe64 $Path
    $Imports = & dumpbin.exe /DEPENDENTS $Path
    if ($LASTEXITCODE -ne 0) { throw 'MSVC dependency inspection failed.' }
    $Dependencies = @($Imports | ForEach-Object {
        if ($_ -match '^\s+([A-Za-z0-9._-]+\.(?:dll|drv))\s*$') { $Matches[1].ToLowerInvariant() }
    } | Sort-Object -Unique)
    if ($Dependencies.Count -eq 0) { throw 'No Windows system imports found; dependency inspection is incomplete.' }
    $SystemNames = @('advapi32.dll','authz.dll','bcrypt.dll','bcryptprimitives.dll','cabinet.dll','cfgmgr32.dll','combase.dll',
        'comdlg32.dll','credui.dll','crypt32.dll','cryptbase.dll','cryptsp.dll','dbghelp.dll','dnsapi.dll','dwmapi.dll','gdi32.dll',
        'imm32.dll','iphlpapi.dll','kernel32.dll','kernelbase.dll','msvcrt.dll','ncrypt.dll','netapi32.dll','normaliz.dll',
        'ntdll.dll','ole32.dll','oleaut32.dll','powrprof.dll','psapi.dll','rpcrt4.dll','secur32.dll','setupapi.dll',
        'shell32.dll','shlwapi.dll','user32.dll','userenv.dll','ucrtbase.dll','uxtheme.dll','version.dll','wevtapi.dll',
        'winhttp.dll','wininet.dll','winmm.dll','winspool.drv','wintrust.dll','wldap32.dll','ws2_32.dll','wtsapi32.dll',
        'xmllite.dll')
    $Records = @()
    foreach ($Dependency in $Dependencies) {
        if ($Dependency -like 'api-ms-win-*.dll' -or $Dependency -like 'ext-ms-win-*.dll') {
            $Records += @{name = $Dependency; provider = 'Windows API set'}
            continue
        }
        if ($SystemNames -notcontains $Dependency) { throw "Unpackaged non-system dependency $Dependency in $([IO.Path]::GetFileName($Path)). Static CRT/system linkage is required." }
        $SystemPath = Join-Path ([Environment]::SystemDirectory) $Dependency
        if (-not (Test-Path -LiteralPath $SystemPath)) { throw "Missing Windows runtime dependency: $Dependency" }
        $Records += @{name = $Dependency; provider = 'Windows'; sha256_on_build_host = (Get-Hash $SystemPath)}
    }
    return $Records
}

try {
    if (-not $Windows -or -not [Environment]::Is64BitProcess) { $Problems.Add('Use 64-bit Windows with a Visual Studio 2022 x64 Developer PowerShell.') }
    $SigningCheck = Get-BirdeskSigningConfig $Mode
    foreach ($Err in $SigningCheck.Errors) { $Problems.Add($Err) }
    if (-not $Check -and -not $Problems.Count) { $Signer = Initialize-BirdeskSigner $Mode }
    foreach ($Name in (Get-BirdeskSigningEnvNames)) { Set-BuildEnvironment $Name $null }
    $HostedCiException = $AllowHostedCiBuild -and $env:GITHUB_ACTIONS -eq 'true' -and $env:RUNNER_ENVIRONMENT -eq 'github-hosted'
    if ($AllowHostedCiBuild -and -not $HostedCiException) { $Problems.Add('-AllowHostedCiBuild is restricted to the explicitly selected disposable GitHub-hosted CI build environment.') }
    if ($Windows) {
        $Principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
        if ($Principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) -and -not $HostedCiException) {
            $Problems.Add('Build as a standard user. Only the explicit -AllowHostedCiBuild exception is supported on disposable GitHub-hosted CI runners.')
        }
        if ($env:VSCMD_ARG_TGT_ARCH -ne 'x64') { $Problems.Add('Enter the Visual Studio 2022 x64 Developer PowerShell environment (VSCMD_ARG_TGT_ARCH=x64).') }
        if (-not $env:VCToolsVersion -or $env:VCToolsVersion -notmatch '^14\.[34]\d\.') { $Problems.Add('The pinned libsodium library requires Visual Studio 2022 MSVC v143.') }
    }
    foreach ($Name in @('git','python','node','npm','rustup','cmake','cl.exe','link.exe','dumpbin.exe','rc.exe')) {
        if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) { $Problems.Add("Missing command: $Name") }
    }
    $FoundInno = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    if ($FoundInno) { $Inno = $FoundInno.Source }
    if (-not $Inno -and ${env:ProgramFiles(x86)}) {
        $Candidate = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6/ISCC.exe'
        if (Test-Path -LiteralPath $Candidate) { $Inno = $Candidate }
    }
    if (-not $Inno) { $Problems.Add('Install Inno Setup 6.3+; ISCC.exe must be on PATH or in its standard installation directory.') }
    elseif ($Windows) {
        $InnoVersion = (Get-Item -LiteralPath $Inno).VersionInfo.FileVersion
        if ($InnoVersion -notmatch '^([1-9]\d*\.\d+\.\d+)') {
            $Psi = [Diagnostics.ProcessStartInfo]::new($Inno, '-')
            $Psi.RedirectStandardInput = $true
            $Psi.RedirectStandardOutput = $true
            $Psi.RedirectStandardError = $true
            $Psi.UseShellExecute = $false
            $Psi.CreateNoWindow = $true
            $Proc = [Diagnostics.Process]::Start($Psi)
            try {
                $Proc.StandardInput.Close()
                $Banner = $Proc.StandardOutput.ReadToEnd()
                $null = $Proc.StandardError.ReadToEnd()
                $Proc.WaitForExit()
            } finally { $Proc.Dispose() }
            if ($Banner -match 'Compiler engine version:\s*Inno Setup\s+(\d+\.\d+\.\d+)') { $InnoVersion = $Matches[1] }
        }
        if ($InnoVersion -notmatch '^(\d+\.\d+\.\d+)' -or [Version]$Matches[1] -lt [Version]'6.3.0') { $Problems.Add('Inno Setup 6.3+ is required.') }
    }
    foreach ($Name in @('RUSTFLAGS','CARGO_ENCODED_RUSTFLAGS','CARGO_BUILD_RUSTFLAGS','CARGO_BUILD_TARGET','RUSTC_WRAPPER','RUSTC_WORKSPACE_WRAPPER',
            'SODIUM_LIB_DIR','SODIUM_SHARED','SODIUM_STATIC','SODIUM_USE_PKG_CONFIG','LIBSODIUM_DYNAMIC','LIBSODIUM_SHARED','LIBSODIUM_STATIC',
            'CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS')) {
        if ([Environment]::GetEnvironmentVariable($Name)) { $Problems.Add("Unset conflicting build override: $Name") }
    }
    if ($Offline -and $Mode -eq 'Production') { $Problems.Add('Production signing requires an online trusted timestamp; -Offline is supported for Development builds only.') }
    if ($Offline -and (-not $env:BIRDESK_LIBSODIUM_ARCHIVE -or -not $env:BIRDESK_WINSW_BINARY)) {
        $Problems.Add('-Offline requires BIRDESK_LIBSODIUM_ARCHIVE and BIRDESK_WINSW_BINARY with the exact pinned assets.')
    }
    if (Get-Command python -ErrorAction SilentlyContinue) {
        $null = & python -c 'import sys; sys.exit(0 if sys.version_info >= (3,11) else 1)'
        if ($LASTEXITCODE -ne 0) { $Problems.Add('Python 3.11+ is required.') }
    }
    if (Get-Command node -ErrorAction SilentlyContinue) {
        $Node = & node --version
        if ($LASTEXITCODE -ne 0 -or $Node -notmatch '^v24\.\d+\.\d+$') { $Problems.Add('Use Node 24 for this source distribution.') }
    }
    Set-BuildEnvironment 'RUSTUP_AUTO_INSTALL' '0'
    if (Get-Command rustup -ErrorAction SilentlyContinue) {
        $Toolchains = & rustup toolchain list
        if ($LASTEXITCODE -ne 0 -or -not ($Toolchains -match '^1\.100\.1-x86_64-pc-windows-msvc(?:\s|$)')) {
            $Problems.Add('Install the exact toolchain: rustup toolchain install 1.100.1-x86_64-pc-windows-msvc --profile minimal')
        } else {
            $RustInfo = & rustup run $Rust rustc -vV
            if ($LASTEXITCODE -ne 0 -or -not ($RustInfo -match '^release: 1\.100\.1$') -or -not ($RustInfo -match '^host: x86_64-pc-windows-msvc$')) {
                $Problems.Add('The selected Rust compiler is not the pinned Windows MSVC x64 toolchain.')
            }
        }
    }
    $Fixture = Join-Path $Repo 'infra/relay-engine/db_v2.sqlite3'
    if ((Get-Hash $Fixture) -ne 'fdf5c418a99a20d159ca35355e49ee33b94eae5db50b6b183a97d3dfa9963964') {
        $Problems.Add('The compile-time SQLx fixture does not match the reviewed synthetic database.')
    }
    $Technician = $null
    if ($TechnicianVersion -and $Product -ne 'Store') { throw '-TechnicianVersion is only available for Store-only builds.' }
    if ($TechnicianPath -or $TechnicianSha256 -or $TechnicianVersion) {
        if ($Product -eq 'Server') { throw 'Only SmartAssist Store can bundle Technician.' }
        if (-not $TechnicianPath) { throw 'Bundling Technician requires -TechnicianPath.' }
        $TechnicianPath = [IO.Path]::GetFullPath($TechnicianPath)
        $ClientVersion = if ($DevelopmentLabel) { "$Version+$DevelopmentLabel" } else { $Version }
        $AzureSignTool = if ($SigningCheck.Method -eq 'AzureArtifactSigning') { $SigningCheck.SignTool } else { '' }
        $Technician = Get-IntegratedTechnician $TechnicianPath $TechnicianSha256 $ClientVersion $Mode $TechnicianVersion $AzureSignTool
    }
    if ($Check) {
        @{ok = ($Problems.Count -eq 0); mode = $Mode; product = $Product; source_version = $Version; target = $Target;
          rust = $Rust; output = $Output; errors = @($Problems)} | ConvertTo-Json -Depth 5
        if ($Problems.Count) { exit 1 }
        exit 0
    }
    if ($Problems.Count) { throw ($Problems -join "`n") }
    # Finish and verify BirdeskServer before embedding that exact installer.
    $Products = if ($Product -eq 'Server') { @('server') } else { @('server','store') }
    $Suffix = if ($Mode -eq 'Development') { '-UNSIGNED-DEVELOPMENT' } else { '' }
    if ($DevelopmentLabel) { $Suffix = "-$DevelopmentLabel$Suffix" }
    $null = [IO.Directory]::CreateDirectory($Output)
    $OutputLock = [IO.File]::Open((Join-Path $Output '.package.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    $RecordPath = Join-Path $Output "artifacts-$Version-$Product-$Mode.json"
    if (Test-Path -LiteralPath $RecordPath) { throw 'Artifact record already exists; choose a fresh -Output directory.' }
    if ($Product -eq 'Store' -and (Test-Path -LiteralPath (Join-Path $Output 'server'))) {
        throw 'Separate server output already exists; choose a fresh -Output directory.'
    }
    foreach ($Item in $Products) {
        $Name = if ($Item -eq 'store') { 'SmartAssist' } else { 'BirdeskServer' }
        foreach ($Path in @((Join-Path $Output "$Name-Setup-$Version-windows-x64$Suffix.exe"), (Join-Path $Output "runtime-$Item-$Version-windows-x64$Suffix"))) {
            if (Test-Path -LiteralPath $Path) { throw 'Output already exists; choose a fresh -Output directory.' }
        }
    }
    $Cache = Join-Path $Repo 'target/server-windows'
    $null = New-Item -ItemType Directory -Force $Cache
    $BuildLock = [IO.File]::Open((Join-Path $Cache 'builder.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    # Stage beside the final output so directory publication is atomic even when
    # the caller selects another drive for -Output.
    $Staging = Join-Path $Output ('.package-' + [Guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory $Staging
    $LockHashes = @{}
    foreach ($Relative in @('Cargo.lock','rust-toolchain.toml','smartassist/portal/package-lock.json')) { $LockHashes[$Relative] = Get-Hash (Join-Path $Repo $Relative) }
    $SodiumArchive = $env:BIRDESK_LIBSODIUM_ARCHIVE
    $WinSwBinary = $env:BIRDESK_WINSW_BINARY
    $WebView2Archive = $env:BIRDESK_WEBVIEW2_ARCHIVE
    # Cargo/npm/build scripts must not inherit deployment or signing secrets.
    foreach ($Name in @([Environment]::GetEnvironmentVariables('Process').Keys)) {
        if ($Name -like 'BIRDESK_*') { Set-BuildEnvironment $Name $null }
    }
    $SodiumArgs = @((Join-Path $Repo 'scripts/prepare_sodium.py'))
    if ($SodiumArchive) { $SodiumArgs += @('--archive', $SodiumArchive) }
    if ($Offline -and -not $SodiumArchive) { throw '-Offline requires BIRDESK_LIBSODIUM_ARCHIVE containing the exact pinned ZIP.' }
    $SodiumJson = & python @SodiumArgs
    if ($LASTEXITCODE -ne 0) { throw 'Pinned sodium preparation failed; insecure bundled fallback is refused.' }
    $Sodium = $SodiumJson | ConvertFrom-Json
    if ($Sodium.target -ne $Target -or $Sodium.crt -ne 'MT_StaticRelease' -or
        (Get-Hash (Join-Path $Sodium.lib_dir 'libsodium.lib')) -cne $Sodium.library_sha256) { throw 'Prepared sodium architecture/CRT/hash mismatch.' }
    $WinSwArgs = @((Join-Path $Repo 'scripts/prepare_windows_service.py'))
    if ($WinSwBinary) { $WinSwArgs += @('--binary', $WinSwBinary) }
    if ($Offline -and -not $WinSwBinary) { throw '-Offline requires BIRDESK_WINSW_BINARY containing the exact pinned official wrapper.' }
    $WinSwJson = & python @WinSwArgs
    if ($LASTEXITCODE -ne 0) { throw 'Pinned WinSW preparation failed.' }
    $WinSw = $WinSwJson | ConvertFrom-Json
    if ((Get-Hash $WinSw.path) -cne $WinSw.sha256) { throw 'Prepared WinSW hash mismatch.' }
    $WebView2 = $null
    if ($Products -contains 'store') {
        $WvArgs = @((Join-Path $Repo 'scripts/prepare_webview2.py'))
        if ($WebView2Archive) { $WvArgs += @('--archive', $WebView2Archive) }
        if ($Offline -and -not $WebView2Archive) { throw '-Offline requires BIRDESK_WEBVIEW2_ARCHIVE containing the exact pinned NuGet package.' }
        $WvJson = & python @WvArgs
        if ($LASTEXITCODE -ne 0) { throw 'Pinned WebView2 SDK preparation failed.' }
        $WebView2 = $WvJson | ConvertFrom-Json
        if ($WebView2.target -ne $Target -or $WebView2.crt -ne 'MT_StaticRelease' -or
            (Get-Hash (Join-Path $WebView2.include_dir 'WebView2.h')) -cne $WebView2.header_sha256 -or
            (Get-Hash (Join-Path $WebView2.lib_dir 'WebView2LoaderStatic.lib')) -cne $WebView2.library_sha256) {
            throw 'Prepared WebView2 SDK architecture/CRT/hash mismatch.'
        }
    }
    Set-BuildEnvironment 'CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS' '-Ctarget-feature=+crt-static'
    Set-BuildEnvironment 'CARGO_TARGET_DIR' $Cache
    Set-BuildEnvironment 'SODIUM_LIB_DIR' $Sodium.lib_dir
    Set-BuildEnvironment 'RUSTUP_TOOLCHAIN' $Rust
    Set-BuildEnvironment 'DATABASE_URL' ('sqlite://' + $Fixture.Replace('\','/'))
    Set-BuildEnvironment 'SQLX_OFFLINE' 'false'
    if ($Products -contains 'server') {
        Push-Location (Join-Path $Repo 'smartassist/portal')
        try {
            $NpmArgs = @('ci','--ignore-scripts')
            if ($Offline) { $NpmArgs += '--offline' }
            Invoke-Checked 'npm' $NpmArgs
            Invoke-Checked 'npm' @('run','build')
        } finally { Pop-Location }
    }
    $CargoArgs = @('run', $Rust, 'cargo', 'build', '--locked', '--release', '--target', $Target, '--jobs', "$Jobs", '-p', 'smartassist-core', '--bins')
    if ($Products -contains 'server') { $CargoArgs += @('-p','birdesk-server') }
    if ($Products -contains 'store') { $CargoArgs += @('-p','smartassist-store') }
    if ($Offline) { $CargoArgs += '--offline' }
    Push-Location $Repo
    try {
        if ($Products -contains 'server') {
            Invoke-Checked 'rustup' @('run',$Rust,'cargo','clean','--locked','--release','--target',$Target,'-p','birdesk-server')
        }
        Invoke-Checked 'rustup' $CargoArgs
    } finally { Pop-Location }
    $WindowsVersion = Get-BirdeskWindowsVersion $Version
    if ($Products -contains 'store') {
        $DesktopObj = Join-Path $Cache 'desktop-win-obj'
        $DesktopOutDir = Join-Path $Cache "$Target/release"
        $null = New-Item -ItemType Directory -Force $DesktopObj
        $DesktopSrc = Join-Path $Repo 'smartassist/desktop-win'
        $ResDir = Join-Path $Repo 'branding'
        $DesktopRes = Join-Path $DesktopObj 'SmartAssist.res'
        $DesktopExe = Join-Path $DesktopOutDir 'SmartAssist.exe'
        Invoke-Checked 'rc.exe' @('/nologo', '/c65001', '/I', $ResDir, '/I', $DesktopSrc, "/DSMARTASSIST_VERSION_STR=\`"$Version\`"", "/DSMARTASSIST_VERSION_NUM=$($WindowsVersion.Replace('.',','))", '/fo', $DesktopRes, (Join-Path $DesktopSrc 'SmartAssist.rc'))
        Invoke-Checked 'cl.exe' @(
            '/nologo', '/utf-8', '/O2', '/W4', '/WX-', '/EHsc', '/MT', '/std:c++17', '/DUNICODE', '/D_UNICODE',
            "/DSMARTASSIST_VERSION_WSTR=L\`"$Version\`"",
            '/I', $WebView2.include_dir,
            "/Fo$DesktopObj\\", "/Fe$DesktopExe",
            (Join-Path $DesktopSrc 'main.cpp'), $DesktopRes,
            '/link', '/SUBSYSTEM:WINDOWS', '/MANIFEST:EMBED', "/MANIFESTINPUT:$(Join-Path $DesktopSrc 'SmartAssist.manifest')",
            'user32.lib', 'gdi32.lib', 'shell32.lib', 'shlwapi.lib', 'ole32.lib', 'oleaut32.lib', 'advapi32.lib', 'dwmapi.lib', 'version.lib', 'winhttp.lib',
            (Join-Path $WebView2.lib_dir 'WebView2LoaderStatic.lib')
        )
        Assert-BirdeskWindowsVersion $DesktopExe $Version
    }
    foreach ($Relative in $LockHashes.Keys) {
        if ((Get-Hash (Join-Path $Repo $Relative)) -cne $LockHashes[$Relative]) { throw "Locked build input changed: $Relative" }
    }
    $Artifacts = @()
    $BuildDependencies = @{
        libsodium = @{version = $Sodium.version; source_url = $Sodium.source_url; archive_sha256 = $Sodium.archive_sha256; library_sha256 = $Sodium.library_sha256; crt = $Sodium.crt}
        winsw = @{version = $WinSw.version; variant = $WinSw.variant; source_url = $WinSw.source_url; sha256 = $WinSw.sha256; runtime_requirement = $WinSw.runtime_requirement}
    }
    if ($null -ne $WebView2) {
        $BuildDependencies.webview2 = @{version = $WebView2.version; source_url = $WebView2.source_url; archive_sha256 = $WebView2.archive_sha256; header_sha256 = $WebView2.header_sha256; library_sha256 = $WebView2.library_sha256; crt = $WebView2.crt}
    }
    foreach ($Item in $Products) {
        $Payload = Join-Path $Staging $Item
        $null = New-Item -ItemType Directory $Payload
        $MainBinary = if ($Item -eq 'store') { 'smartassist-store.exe' } else { 'birdesk-server.exe' }
        $BinaryNames = if ($Item -eq 'store') { @($MainBinary,'smartassist-tool.exe','SmartAssist.exe') } else { @($MainBinary,'smartassist-tool.exe') }
        $BinaryRecords = @{}
        foreach ($Name in $BinaryNames) {
            $Source = Join-Path $Cache "$Target/release/$Name"
            $Dependencies = @(Inspect-NativeExecutable $Source)
            # --help exits before opening a database or starting any listener.
            Invoke-Checked $Source @('--help')
            $Destination = Join-Path $Payload $Name
            Copy-Item -LiteralPath $Source -Destination $Destination
            Sign-OwnFile $Destination
            $BinaryRecords[$Name] = @{sha256 = (Get-Hash $Destination); linked_libraries = $Dependencies}
        }
        $ServicePath = Join-Path $Payload 'BirdeskService.exe'
        Copy-Item -LiteralPath $WinSw.path -Destination $ServicePath
        if ((Get-Hash $ServicePath) -cne $WinSw.sha256) { throw 'WinSW changed during staging.' }
        if ($SigningCheck.Method -eq 'AzureArtifactSigning') {
            # The pinned NET461 binary is unsigned. Sign only our redistributed copy.
            if ((Get-AuthenticodeSignature -LiteralPath $ServicePath).Status -ne 'NotSigned') {
                throw 'Refusing to overwrite an existing WinSW signature.'
            }
            Sign-OwnFile $ServicePath
            $BinaryRecords['BirdeskService.exe'] = @{sha256 = (Get-Hash $ServicePath); upstream_sha256 = $WinSw.sha256}
        }
        Copy-Item -LiteralPath $WinSw.license_path -Destination (Join-Path $Payload 'WinSW.LICENSE.txt')
        Copy-Item -LiteralPath $Sodium.license_path -Destination (Join-Path $Payload 'libsodium.LICENSE')
        if ($Item -eq 'store') {
            Copy-Item -LiteralPath $WebView2.license_path -Destination (Join-Path $Payload 'WebView2.LICENSE.txt')
            if ($null -ne $Technician) {
                # The portable already has its final signature. Do not execute, unpack or re-sign it.
                $IntegratedName = 'Birdesk-Technician-Integrated.exe'
                Copy-Item -LiteralPath $TechnicianPath -Destination (Join-Path $Payload $IntegratedName)
                $BinaryRecords[$IntegratedName] = $Technician
            }
        }
        foreach ($Name in @('LICENSE','NOTICE')) { Copy-Item -LiteralPath (Join-Path $Repo $Name) -Destination (Join-Path $Payload $Name) }
        Copy-Item -LiteralPath (Join-Path $Repo 'licenses/MIT.txt') -Destination (Join-Path $Payload 'MIT.txt')
        $ScriptFiles = if ($Item -eq 'store') { @('native-common.ps1','manage-native.ps1','README.md') } else { @('native-common.ps1','manage-native.ps1','open-workspace.ps1','README.md') }
        foreach ($Name in $ScriptFiles) {
            $Destination = Join-Path $Payload $Name
            Copy-Item -LiteralPath (Join-Path $Repo "infra/deploy/windows/$Name") -Destination $Destination
            if ($Name -eq 'manage-native.ps1' -and $SigningCheck.Method -eq 'AzureArtifactSigning') {
                Set-PackagedServiceHash $Destination $WinSw.sha256 $BinaryRecords['BirdeskService.exe'].sha256
            }
            if ($Name.EndsWith('.ps1')) { Sign-OwnFile $Destination }
        }
        # Both Inno templates use the same payload filename, but the Store has its own icon.
        $ProductIcon = if ($Item -eq 'store') { 'branding/smartassist.ico' } else { 'branding/birdesk.ico' }
        Copy-Item -LiteralPath (Join-Path $Repo $ProductIcon) -Destination (Join-Path $Payload 'smartassist.ico')
        $Inventory = @{}
        foreach ($File in Get-ChildItem -LiteralPath $Payload -File) { $Inventory[$File.Name] = Get-Hash $File.FullName }
        if ($Item -eq 'store' -and $null -ne $Technician -and $Inventory[$IntegratedName] -cne $Technician.sha256) {
            throw 'The embedded Technician must be byte-identical to the verified portable.'
        }
        $Manifest = @{schema = 1; type = 'birdesk-windows-runtime'; source_version = $Version; product = $Item; architecture = 'x86_64';
            built_at = [DateTime]::UtcNow.ToString('o'); rust = $Rust; target = $Target; node = $Node; crt = 'MT_StaticRelease';
            dependencies = $BuildDependencies; binaries = $BinaryRecords; files = $Inventory; build_inputs = $LockHashes;
            authenticode = ($Mode -eq 'Production'); windows_acceptance = 'pending'; production_released = $false}
        $Manifest.data_included = $false
        $Manifest.database_initialization = 'first-start'
        [IO.File]::WriteAllText((Join-Path $Payload 'runtime-manifest.json'), ($Manifest | ConvertTo-Json -Depth 12), [Text.UTF8Encoding]::new($false))
        $InstallerSource = Join-Path $Repo "infra/deploy/windows/$Item.iss"
        $InstallerArgs = @("/DPayloadDir=$Payload", "/DSourceVersion=$Version", "/DWindowsVersion=$WindowsVersion", "/DOutputPath=$Staging", "/DBuildSuffix=$Suffix")
        if ($Item -eq 'store') {
            $Server = $Artifacts[0]
            $ServerSetup = Join-Path $Staging $Server.file
            if ($Server.product -cne 'server' -or $Server.signed -ne ($Mode -eq 'Production') -or
                (Get-Hash $ServerSetup) -cne $Server.sha256) { throw 'Invalid server installer before embedding.' }
            $InstallerArgs += @("/DServerSetup=$ServerSetup", "/DServerHash=$($Server.sha256)")
        }
        Invoke-Checked $Inno ($InstallerArgs + $InstallerSource)
        $ProductName = if ($Item -eq 'store') { 'SmartAssist' } else { 'BirdeskServer' }
        $SetupName = "$ProductName-Setup-$Version-windows-x64$Suffix.exe"
        $Setup = Join-Path $Staging $SetupName
        if (-not (Test-Path -LiteralPath $Setup)) { throw 'Inno Setup did not produce the expected installer.' }
        Assert-BirdeskWindowsVersion $Setup $Version
        Sign-OwnFile $Setup
        $Artifact = @{file = $SetupName; sha256 = (Get-Hash $Setup); product = $Item; signed = ($Mode -eq 'Production'); data_included = $false; database_initialization = 'first-start'; windows_acceptance = 'pending'; production_released = $false}
        if ($Item -eq 'store') {
            if ((Get-Hash $ServerSetup) -cne $Server.sha256) { throw 'Server installer changed during packaging.' }
            $Artifact.optional_server_sha256 = $Server.sha256
        }
        $Artifacts += $Artifact
    }
    if ($Product -eq 'Store') {
        Save-BirdeskStandaloneServer $Staging $Output $Artifacts[0] $Version $Mode
        $Artifacts = @($Artifacts[1])
    }
    $StagedRecord = Join-Path $Staging 'artifacts.json'
    [IO.File]::WriteAllText($StagedRecord, (@{source_version = $Version; artifacts = $Artifacts; dependencies = $BuildDependencies} | ConvertTo-Json -Depth 10), [Text.UTF8Encoding]::new($false))
    if (Test-Path -LiteralPath $RecordPath) { throw 'Artifact record appeared during build; nothing was overwritten.' }
    foreach ($Artifact in $Artifacts) {
        [IO.File]::Move((Join-Path $Staging $Artifact.file), (Join-Path $Output $Artifact.file))
        $RuntimeName = "runtime-$($Artifact.product)-$Version-windows-x64$Suffix"
        [IO.Directory]::Move((Join-Path $Staging $Artifact.product), (Join-Path $Output $RuntimeName))
    }
    [IO.File]::Move($StagedRecord, $RecordPath)
    Write-Output "Built $($Artifacts.Count) installer(s) in $Output. Accept each exact SHA-256 on Windows before production release."
} finally {
    foreach ($Name in $ChangedVariables) {
        $Previous = if ($OriginalEnvironment.Contains($Name)) { $OriginalEnvironment[$Name] } else { $null }
        Set-BirdeskProcessVariable $Name $Previous
    }
    Close-BirdeskSigner $Signer
    if ($null -ne $BuildLock) { $BuildLock.Dispose() }
    if ($null -ne $OutputLock) { $OutputLock.Dispose() }
    if ($Staging -and (Test-Path -LiteralPath $Staging)) { Remove-Item -LiteralPath $Staging -Recurse -Force }
}
