# SPDX-License-Identifier: MIT
# Compile the three download products. Does not install or launch the products.
[CmdletBinding()]
param(
    [ValidateSet('Development','Production')][string]$Mode = 'Development',
    [string]$Settings = '',
    [ValidateRange(1,32)][int]$Jobs = 4,
    [switch]$Check
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$Repo = Split-Path -Parent $PSScriptRoot
$OriginalEnvironment = [Environment]::GetEnvironmentVariables('Process')
$Version = (Get-Content -LiteralPath (Join-Path $Repo 'package.json') -Raw | ConvertFrom-Json).version
. (Join-Path $PSScriptRoot 'signing-common.ps1')
. (Join-Path $PSScriptRoot 'windows-version.ps1')
$VcpkgCommit = '9e593bb18ea69cc5095e012465dcd675a822ed0d'
$Problems = [Collections.Generic.List[string]]::new()

function Invoke-Checked([string]$Executable, [string[]]$Arguments) {
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$([IO.Path]::GetFileName($Executable)) failed (exit $LASTEXITCODE)." }
}
function Set-BuildValue([string]$Name, $Value) {
    Set-BirdeskProcessVariable $Name $Value
}
function Get-Digest([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}
function Write-Json([string]$Path, $Value) {
    [IO.File]::WriteAllText($Path, (($Value | ConvertTo-Json -Depth 20) + "`n"), [Text.UTF8Encoding]::new($false))
}
function Assert-WindowsPe([string]$Path, [bool]$Require64) {
    $Stream = [IO.File]::OpenRead($Path)
    $Reader = [IO.BinaryReader]::new($Stream)
    try {
        if ($Reader.ReadUInt16() -ne 0x5A4D) { throw 'Expected a Windows executable.' }
        $Stream.Position = 0x3c
        $Offset = $Reader.ReadUInt32()
        if ($Offset + 26 -gt $Stream.Length) { throw 'Invalid Windows executable header.' }
        $Stream.Position = $Offset
        if ($Reader.ReadUInt32() -ne 0x4550) { throw 'Expected a Windows PE header.' }
        $Machine = $Reader.ReadUInt16()
        $Stream.Position = $Offset + 24
        $Magic = $Reader.ReadUInt16()
        if (-not (($Machine -eq 0x8664 -and $Magic -eq 0x20b) -or ($Machine -eq 0x14c -and $Magic -eq 0x10b))) { throw 'Unsupported Windows executable architecture.' }
        if ($Require64 -and $Machine -ne 0x8664) { throw 'Expected Windows AMD64.' }
    } finally { $Reader.Dispose(); $Stream.Dispose() }
}
function Assert-CleanStore([string]$Payload, [string]$TechnicianSha256, [string]$SuiteVersion, [string]$BuildMode) {
    $Manifest = Get-Content -LiteralPath (Join-Path $Payload 'runtime-manifest.json') -Raw | ConvertFrom-Json
    if ($Manifest.product -ne 'store' -or $Manifest.data_included -ne $false -or $Manifest.database_initialization -ne 'first-start') {
        throw 'Store must initialize a fresh database; a data-bearing payload is refused.'
    }
    $IntegratedName = 'Birdesk-Technician-Integrated.exe'
    $Expected = @('SmartAssist.exe','smartassist-store.exe','smartassist-tool.exe',$IntegratedName,'BirdeskService.exe','WinSW.LICENSE.txt','WebView2.LICENSE.txt','libsodium.LICENSE','LICENSE','NOTICE','MIT.txt','native-common.ps1','manage-native.ps1','README.md','smartassist.ico','runtime-manifest.json')
    $Client = $Manifest.binaries.$IntegratedName
    $Signed = $BuildMode -eq 'Production'
    if ($TechnicianSha256 -cnotmatch '^[a-f0-9]{64}$' -or $Manifest.source_version -cne $SuiteVersion -or
        $Manifest.authenticode -ne $Signed -or $Manifest.files.$IntegratedName -cne $TechnicianSha256 -or
        $Client.edition -cne 'technician' -or $Client.version -cne $SuiteVersion -or
        $Client.sha256 -cne $TechnicianSha256 -or $Client.signed -ne $Signed) {
        throw 'Store must include the same Technician executable as the coordinated Windows release.'
    }
    if (@(Compare-Object @($Manifest.files.PSObject.Properties.Name) @($Expected | Where-Object { $_ -ne 'runtime-manifest.json' })).Count) {
        throw 'Store inventory differs from the explicit clean installer file list.'
    }
    foreach ($File in Get-ChildItem -LiteralPath $Payload -Recurse -Force) {
        if ($File.PSIsContainer -or ($File.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw 'Unexpected directory or link in the clean Store payload.'
        }
        if ($File.Name -cnotin $Expected) { throw 'Unreviewed file in the clean Store payload.' }
        $Stream = [IO.File]::OpenRead($File.FullName)
        try {
            $Header = New-Object byte[] 16
            $Read = $Stream.Read($Header,0,16)
            if ($Read -eq 16 -and [Text.Encoding]::ASCII.GetString($Header) -ceq "SQLite format 3`0") { throw 'A database was found inside the clean Store payload.' }
        } finally { $Stream.Dispose() }
        if ($File.Name -ne 'runtime-manifest.json' -and (Get-Digest $File.FullName) -cne $Manifest.files.($File.Name)) {
            throw 'Store payload changed after compilation.'
        }
    }
    foreach ($Name in $Expected) {
        if (-not (Test-Path -LiteralPath (Join-Path $Payload $Name) -PathType Leaf)) { throw 'Incomplete Store payload.' }
    }
}

try {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitProcess) {
        throw 'Run this script on Windows x64, as a standard user, in a Visual Studio 2022 x64 Developer PowerShell.'
    }
    # Keep signing inputs out of the tools used even for prerequisite checks.
    $SigningCheck = Get-BirdeskSigningConfig $Mode
    foreach ($Err in $SigningCheck.Errors) { $Problems.Add($Err) }
    $SigningValues = @{}
    foreach ($Name in (Get-BirdeskSigningEnvNames)) {
        if ($Mode -eq 'Production') { $SigningValues[$Name] = [Environment]::GetEnvironmentVariable($Name) }
        Set-BuildValue $Name $null
    }
    $Principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if ($Principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        $Problems.Add('Compile as a standard user. Elevation is needed only for installing prerequisite system tools.')
    }
    if (-not $Settings) { $Settings = Join-Path $Repo 'build-support/windows-deployment.json' }
    if (-not (Test-Path -LiteralPath $Settings -PathType Leaf)) { throw 'Public deployment settings are missing; use the complete Windows build kit.' }
    $Deployment = Get-Content -LiteralPath $Settings -Raw | ConvertFrom-Json
    $Allowed = @('BIRDESK_RENDEZVOUS_SERVER','BIRDESK_RELAY_SERVER','BIRDESK_API_URL','BIRDESK_PUBLIC_KEY','BIRDESK_VPS_MODE','BIRDESK_TRANSPORT')
    foreach ($Property in $Deployment.PSObject.Properties) {
        if ($Property.Name -notin $Allowed -or $Property.Value -isnot [string]) { throw 'Only public deployment settings are accepted.' }
        Set-BuildValue $Property.Name $Property.Value
    }
    if (-not (Get-Command cl.exe -ErrorAction SilentlyContinue)) {
        $VsWhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
        if (Test-Path -LiteralPath $VsWhere) {
            $VsDirectory = @(& $VsWhere -latest -products '*' -version '[17.0,18.0)' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath)
            if ($VsDirectory.Count -eq 1 -and $VsDirectory[0]) {
                & (Join-Path $VsDirectory[0].Trim() 'Common7/Tools/Launch-VsDevShell.ps1') -Arch amd64 -HostArch amd64 -SkipAutomaticLocation
            }
        }
    }
    foreach ($Name in @('git','python','node','npm','rustup','cargo','flutter','cmake','cl.exe','link.exe','dumpbin.exe','clang.exe')) {
        if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) { $Problems.Add("Missing prerequisite: $Name") }
    }
    $Inno = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    if (-not $Inno -and -not (Test-Path -LiteralPath (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6/ISCC.exe'))) {
        $Problems.Add('Install Inno Setup 6.3+ with the Italian language file.')
    }
    if ($env:VSCMD_ARG_TGT_ARCH -ne 'x64' -or $env:VCToolsVersion -notmatch '^14\.[34]\d\.') {
        $Problems.Add('Visual Studio 2022 x64 C++/Windows SDK environment is required.')
    }
    if (Get-Command node -ErrorAction SilentlyContinue) {
        if ((& node --version) -notmatch '^v24\.') { $Problems.Add('Node 24 is required.') }
    }
    if (Get-Command python -ErrorAction SilentlyContinue) {
        & python -c 'import sys; sys.exit(0 if sys.version_info >= (3,11) else 1)'
        if ($LASTEXITCODE -ne 0) { $Problems.Add('Python 3.11+ is required.') }
    }
    if (Get-Command rustup -ErrorAction SilentlyContinue) {
        if (-not ((& rustup toolchain list) -match '^1\.100\.1-x86_64-pc-windows-msvc(?:\s|$)')) {
            $Problems.Add('Install Rust 1.100.1-x86_64-pc-windows-msvc with rustfmt.')
        }
    }
    if (Get-Command flutter -ErrorAction SilentlyContinue) {
        $Flutter = ((& flutter --version --machine) -join "`n") | ConvertFrom-Json
        if ($Flutter.frameworkVersion -ne '3.24.5') { $Problems.Add('Flutter must be exactly 3.24.5.') }
    }
    if ($Check) {
        @{ok = ($Problems.Count -eq 0); products = @('Lite','Technician','SmartAssist'); mode = $Mode; errors = @($Problems)} | ConvertTo-Json
        if ($Problems.Count) { exit 1 }
        exit 0
    }
    if ($Problems.Count) { throw ($Problems -join "`n") }
    $Runtime = Join-Path $Repo 'runtime'
    foreach ($Name in @('cache/npm','cache/dart','cache/vcpkg','cache/pip','toolchains','tmp','packages')) {
        $null = New-Item -ItemType Directory -Force (Join-Path $Runtime $Name)
    }
    Set-BuildValue 'npm_config_cache' (Join-Path $Runtime 'cache/npm')
    Set-BuildValue 'PUB_CACHE' (Join-Path $Runtime 'cache/dart')
    Set-BuildValue 'PIP_CACHE_DIR' (Join-Path $Runtime 'cache/pip')
    Set-BuildValue 'TEMP' (Join-Path $Runtime 'tmp')
    Set-BuildValue 'TMP' (Join-Path $Runtime 'tmp')
    Set-BuildValue 'VCPKG_DEFAULT_BINARY_CACHE' (Join-Path $Runtime 'cache/vcpkg')
    Set-BuildValue 'VCPKG_MAX_CONCURRENCY' "$Jobs"
    Set-BuildValue 'VCPKG_DEFAULT_TRIPLET' 'x64-windows-static'
    Set-BuildValue 'VCPKG_DEFAULT_HOST_TRIPLET' 'x64-windows-static'
    Set-BuildValue 'CARGO_BUILD_JOBS' "$Jobs"
    Set-BuildValue 'FLUTTER_SUPPRESS_ANALYTICS' 'true'
    Set-BuildValue 'DART_SUPPRESS_ANALYTICS' 'true'
    if (-not $env:LIBCLANG_PATH) { Set-BuildValue 'LIBCLANG_PATH' (Split-Path (Get-Command clang.exe).Source) }
    $PythonEnv = Join-Path $Runtime 'toolchains/python-build'
    if (-not (Test-Path -LiteralPath (Join-Path $PythonEnv 'Scripts/python.exe'))) {
        Invoke-Checked 'python' @('-m','venv',$PythonEnv)
    }
    $CargoTools = Join-Path $Runtime 'toolchains/cargo-tools'
    $env:PATH = (Join-Path $PythonEnv 'Scripts') + ';' + (Join-Path $CargoTools 'bin') + ';' + $env:PATH
    $HostShell = (Get-Process -Id $PID).Path
    Invoke-Checked 'python' @((Join-Path $Repo 'clients/policy/prepare.py'))
    Invoke-Checked 'rustup' @('component','add','rustfmt','--toolchain','1.100.1-x86_64-pc-windows-msvc')
    $Run = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)
    $Work = Join-Path $Runtime "build/windows-$Run"
    $Stage = Join-Path $Work 'downloads'
    $null = New-Item -ItemType Directory -Force $Stage
    $Vcpkg = Join-Path $Runtime 'toolchains/vcpkg'
    if (-not (Test-Path -LiteralPath (Join-Path $Vcpkg '.git'))) {
        if (Test-Path -LiteralPath $Vcpkg) { throw 'Refusing to overwrite an existing non-Git vcpkg directory.' }
        Invoke-Checked 'git' @('clone','https://github.com/microsoft/vcpkg.git',$Vcpkg)
        Invoke-Checked 'git' @('-C',$Vcpkg,'checkout','--detach',$VcpkgCommit)
    }
    if (((& git -C $Vcpkg rev-parse HEAD) -join '').Trim() -cne $VcpkgCommit) { throw 'The vcpkg checkout does not match the reviewed pin.' }
    Invoke-Checked (Join-Path $Vcpkg 'bootstrap-vcpkg.bat') @('-disableMetrics')
    Set-BuildValue 'VCPKG_ROOT' $Vcpkg
    Set-BuildValue 'VCPKG_INSTALLED_ROOT' (Join-Path $Vcpkg 'installed')
    Push-Location (Join-Path $Repo 'clients/native')
    try {
        Invoke-Checked (Join-Path $Vcpkg 'vcpkg.exe') @('install','--triplet','x64-windows-static','--host-triplet','x64-windows-static',"--x-install-root=$Vcpkg/installed")
        # Bridge expansion runs the native build scripts and needs verified sodium too.
        $SodiumJson = & python (Join-Path $Repo 'scripts/prepare_sodium.py')
        if ($LASTEXITCODE -ne 0) { throw 'Pinned sodium preparation failed.' }
        $Sodium = $SodiumJson | ConvertFrom-Json
        Set-BuildValue 'SODIUM_LIB_DIR' $Sodium.lib_dir
        Invoke-Checked 'cargo' @('install','cargo-expand','--version','1.0.95','--locked','--root',$CargoTools)
        Invoke-Checked 'cargo' @('install','flutter_rust_bridge_codegen','--version','1.80.1','--features','uuid','--locked','--root',$CargoTools)
        Push-Location flutter
        try { Invoke-Checked 'flutter' @('pub','get') } finally { Pop-Location }
        $FrbArgs = @('--rust-input','src/flutter_ffi.rs','--dart-output','flutter/lib/generated_bridge.dart','--c-output','src/bridge_generated.h')
        $LlvmRoot = Split-Path -Parent $env:LIBCLANG_PATH
        if ($LlvmRoot -and (Test-Path -LiteralPath (Join-Path $LlvmRoot 'bin/libclang.dll') -PathType Leaf)) {
            $FrbArgs += @('--llvm-path', $LlvmRoot.Replace('\','/'))
        }
        # Version 1.80.1 accepts only info or debug, unlike other Rust tools.
        $PriorLog = [Environment]::GetEnvironmentVariable('RUST_LOG')
        try {
            Set-BuildValue 'RUST_LOG' 'info'
            Invoke-Checked 'flutter_rust_bridge_codegen' $FrbArgs
        } finally { Set-BuildValue 'RUST_LOG' $PriorLog }
    } finally { Pop-Location }
    # Each builder gets its own process so compiler overrides cannot leak into the next product.
    foreach ($Name in @('SODIUM_LIB_DIR','CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS')) { Set-BuildValue $Name $null }
    Invoke-Checked $HostShell @('-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $Repo 'scripts/tests/test_windows_installer.ps1'))
    Invoke-Checked $HostShell @('-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $Repo 'scripts/tests/test_windows_downloads.ps1'))
    Invoke-Checked $HostShell @('-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $Repo 'scripts/tests/test_signing_common.ps1'))
    $Artifacts = @()
    $ClientSuffix = if ($Mode -eq 'Production') { 'release-candidate' } else { 'UNSIGNED-DEVELOPMENT' }
    foreach ($Edition in @('Lite','Technician')) {
        $Out = Join-Path $Work $Edition.ToLowerInvariant()
        try {
            foreach ($Name in $SigningValues.Keys) { Set-BuildValue $Name $SigningValues[$Name] }
            Invoke-Checked $HostShell @('-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $Repo 'scripts/build-client.ps1'),'-Mode',$Mode,'-Edition',$Edition,'-Output',$Out,'-Jobs',"$Jobs")
        } finally { foreach ($Name in $SigningValues.Keys) { Set-BuildValue $Name $null } }
        $Record = Get-Content -LiteralPath (Join-Path $Out 'artifact.json') -Raw | ConvertFrom-Json
        $ExpectedName = "birdesk-$($Edition.ToLowerInvariant())-$Version-windows-x64-$ClientSuffix.exe"
        if ($Record.edition -cne $Edition.ToLowerInvariant() -or $Record.file -cne $ExpectedName) {
            throw 'Client edition, version or mode does not match its artifact record.'
        }
        if ($Edition -eq 'Technician') {
            $TechnicianPath = Join-Path $Out $Record.file
            $TechnicianSha256 = $Record.sha256
        }
        $Artifacts += @{file=$Record.file; edition=$Record.edition; sha256=$Record.sha256; signed=$Record.signed; data_included=$false; native_features=$Record.native_features; native_dependencies=$Record.native_dependencies}
        Copy-Item -LiteralPath (Join-Path $Out $Record.file) -Destination $Stage
    }
    $StoreOut = Join-Path $Work 'store'
    try {
        foreach ($Name in $SigningValues.Keys) { Set-BuildValue $Name $SigningValues[$Name] }
        Invoke-Checked $HostShell @('-NoLogo','-NoProfile','-ExecutionPolicy','Bypass','-File',(Join-Path $Repo 'scripts/build-server.ps1'),'-Mode',$Mode,'-Product','Store','-Output',$StoreOut,'-Jobs',"$Jobs",
            '-TechnicianPath',$TechnicianPath,'-TechnicianSha256',$TechnicianSha256)
    } finally { foreach ($Name in $SigningValues.Keys) { Set-BuildValue $Name $null } }
    $StoreRecord = Get-Content -LiteralPath (Join-Path $StoreOut "artifacts-$Version-Store-$Mode.json") -Raw | ConvertFrom-Json
    if (@($StoreRecord.artifacts).Count -ne 1 -or $StoreRecord.artifacts[0].product -ne 'store') { throw 'Expected exactly one SmartAssist installer.' }
    $Store = $StoreRecord.artifacts[0]
    $Suffix = if ($Mode -eq 'Development') { '-UNSIGNED-DEVELOPMENT' } else { '' }
    Assert-CleanStore (Join-Path $StoreOut "runtime-store-$Version-windows-x64$Suffix") $TechnicianSha256 $Version $Mode
    # Keep the optional server out of $Stage, the download ZIP and build-results.
    # Its digest is pinned inside Inno and must match the standalone setup too.
    $ServerSetup = Join-Path $StoreOut "server/BirdeskServer-Setup-$Version-windows-x64$Suffix.exe"
    Assert-WindowsPe $ServerSetup $false
    Assert-BirdeskWindowsVersion $ServerSetup $Version
    if ((Get-Digest $ServerSetup) -cne $Store.optional_server_sha256) { throw 'Standalone server differs from the embedded installer.' }
    $ServerSignature = Get-AuthenticodeSignature -LiteralPath $ServerSetup
    if ($Mode -eq 'Production') {
        if ($ServerSignature.Status -ne 'Valid') { throw 'Invalid standalone server signature.' }
        if ($SigningCheck.Method -eq 'AzureArtifactSigning') {
            Assert-BirdeskAzureSignature -Path $ServerSetup -SignTool $SigningCheck.SignTool
        }
    } elseif ($ServerSignature.Status -ne 'NotSigned') { throw 'Unexpected signature on a development server.' }
    $Artifacts += @{file=$Store.file; edition='store'; sha256=$Store.sha256; signed=$Store.signed; data_included=$false}
    Copy-Item -LiteralPath (Join-Path $StoreOut $Store.file) -Destination $Stage
    foreach ($Artifact in $Artifacts) {
        $Path = Join-Path $Stage $Artifact.file
        # Inno Setup may use an x86 bootstrapper around a verified x64 payload.
        Assert-WindowsPe $Path ($Artifact.edition -ne 'store')
        Assert-BirdeskWindowsVersion $Path $Version
        if ((Get-Digest $Path) -cne $Artifact.sha256) { throw 'Artifact digest differs from its builder record.' }
        if ($Artifact.signed -ne ($Mode -eq 'Production')) { throw 'Unexpected signing attestation.' }
        $Signature = Get-AuthenticodeSignature -FilePath $Path
        if ($Artifact.signed -and $Signature.Status -ne 'Valid') { throw 'Invalid Authenticode signature.' }
        if ($SigningCheck.Method -eq 'AzureArtifactSigning') {
            Assert-BirdeskAzureSignature -Path $Path -SignTool $SigningCheck.SignTool
        }
        if (-not $Artifact.signed -and $Signature.Status -ne 'NotSigned') { throw 'Unexpected signature on a development artifact.' }
        $Artifact.size_bytes = (Get-Item -LiteralPath $Path).Length
        $Artifact.platform = 'windows'
        $Artifact.architecture = 'x86_64'
        $Artifact.version = $Version
        $Artifact.windows_acceptance = 'pending'
    }
    # Repackage corresponding public source after bridge generation. Never archive the working tree directly.
    $SourceName = "Birdesk-Sorgenti-$Version-$Run.zip"
    $SourcePath = Join-Path $Runtime "packages/$SourceName"
    Invoke-Checked 'python' @((Join-Path $Repo 'scripts/package_source.py'),'--output',$SourcePath)
    Copy-Item -LiteralPath $SourcePath -Destination $Stage
    Write-Json (Join-Path $Stage 'build-results.json') @{schema=1; source_version=$Version; mode=$Mode; channel='preview'; built_at=[DateTime]::UtcNow.ToString('o'); artifacts=$Artifacts; deployment=$Deployment; source=@{file=$SourceName;sha256=(Get-Digest $SourcePath)}; customer_data_included=$false; installers_executed=$false; windows_acceptance='pending'}
    $Rows = @(Get-ChildItem -LiteralPath $Stage -File | Sort-Object Name | ForEach-Object { (Get-Digest $_.FullName) + ' *' + $_.Name })
    [IO.File]::WriteAllText((Join-Path $Stage 'SHA256SUMS'), (($Rows -join "`n") + "`n"), [Text.UTF8Encoding]::new($false))
    $Archive = Join-Path $Runtime "packages/Birdesk-Download-Windows-$Version-$Run.zip"
    Compress-Archive -LiteralPath @(Get-ChildItem -LiteralPath $Stage -File | ForEach-Object { $_.FullName }) -DestinationPath $Archive -CompressionLevel Optimal
    [IO.File]::WriteAllText(($Archive + '.sha256'), ((Get-Digest $Archive) + ' *' + [IO.Path]::GetFileName($Archive) + "`n"), [Text.UTF8Encoding]::new($false))
    Write-Output "Three Windows products and corresponding public sources: $Archive"
    Write-Output "Separate server installer for local distribution: $ServerSetup"
    Write-Output 'No customer database was included. Windows installation and remote-session acceptance are still pending.'
} finally {
    foreach ($Name in @([Environment]::GetEnvironmentVariables('Process').Keys)) {
        if (-not $OriginalEnvironment.Contains($Name)) { Set-BuildValue $Name $null }
    }
    foreach ($Name in $OriginalEnvironment.Keys) { [Environment]::SetEnvironmentVariable($Name,$OriginalEnvironment[$Name],'Process') }
}
