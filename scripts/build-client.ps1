param(
    [ValidateSet('Production','Development')][string]$Mode = 'Production',
    [ValidateSet('Lite','Technician')][string]$Edition = 'Lite',
    [string]$Output = '',
    [ValidateRange(1,64)][int]$Jobs = 4,
    [ValidatePattern('^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$')][string]$DevelopmentLabel
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$Repo = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'signing-common.ps1')
. (Join-Path $PSScriptRoot 'windows-version.ps1')
$Client = Join-Path $Repo 'clients/native'
if (-not $Output) { $Output = Join-Path $Repo "dist/native/$($Edition.ToLowerInvariant())" }
$Output = [IO.Path]::GetFullPath($Output)
$env:BIRDESK_EDITION = $Edition.ToLowerInvariant()
$AppVersion = (Get-Content (Join-Path $Repo 'package.json') -Raw | ConvertFrom-Json).version
if ($DevelopmentLabel) {
    if ($Mode -ne 'Development' -or $AppVersion.Contains('+')) {
        throw 'A local label requires a development build without existing version metadata.'
    }
    $AppVersion += "+$DevelopmentLabel"
}
$env:BIRDESK_APP_VERSION = $AppVersion
$env:BIRDESK_WINDOWS_VERSION = Get-BirdeskWindowsVersion $AppVersion
$Features = if ($Edition -eq 'Lite') { 'flutter,hwcodec,birdesk-lite' } else { 'flutter,hwcodec' }
$SigningEnvironment = @{}
$Signer = $null
$StagedPayload = $null
$InClient = $false
try {
    foreach ($Name in (Get-BirdeskSigningEnvNames)) {
        $SigningEnvironment[$Name] = [Environment]::GetEnvironmentVariable($Name)
    }
    $Signer = Initialize-BirdeskSigner $Mode
    # Clear before Python, Flutter and Cargo, including deployment preflight.
    foreach ($Name in $SigningEnvironment.Keys) { Set-BirdeskProcessVariable $Name $null }
    New-Item -ItemType Directory -Force $Output | Out-Null
    python (Join-Path $Repo 'clients/policy/prepare.py') --edition $Edition --record (Join-Path $Output 'deployment.json')
    if ($LASTEXITCODE -ne 0) { throw 'birdesk deployment preflight failed' }
    if (-not (Test-Path (Join-Path $Client 'src/bridge_generated.rs'))) {
        throw 'Missing generated Flutter bridge. Run the native-windows CI workflow; it generates the pinned bridge first.'
    }
    # The selected official MSVC library is x64 Release /MT. Match the existing
    # +crt-static policy and reject overrides that could silently select another CRT.
    foreach ($Override in @('RUSTFLAGS', 'CARGO_ENCODED_RUSTFLAGS', 'CARGO_BUILD_RUSTFLAGS', 'CARGO_BUILD_TARGET')) {
        if ([Environment]::GetEnvironmentVariable($Override)) {
            throw "Remove $Override for this Windows x64 build; the reviewed static CRT policy must apply."
        }
    }
    $RustInfo = & rustc -vV
    if ($LASTEXITCODE -ne 0 -or -not ($RustInfo -match '^host: x86_64-pc-windows-msvc$')) {
        throw 'The Windows package requires the x86_64-pc-windows-msvc Rust host toolchain.'
    }
    $SodiumArguments = @((Join-Path $Repo 'scripts/prepare_sodium.py'), '--record', (Join-Path $Output 'native-dependencies.json'))
    $SodiumArchive = [Environment]::GetEnvironmentVariable('BIRDESK_LIBSODIUM_ARCHIVE')
    if ($SodiumArchive) { $SodiumArguments += @('--archive', $SodiumArchive) }
    $SodiumJson = & python @SodiumArguments
    if ($LASTEXITCODE -ne 0) { throw 'Verified libsodium preparation failed; bundled-library fallback is refused.' }
    $Sodium = $SodiumJson | ConvertFrom-Json
    if ($Sodium.target -ne 'x86_64-pc-windows-msvc' -or $Sodium.crt -ne 'MT_StaticRelease') {
        throw 'Unexpected libsodium architecture or CRT.'
    }
    $SodiumLibrary = Join-Path $Sodium.lib_dir 'libsodium.lib'
    if ((Get-FileHash $SodiumLibrary -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Sodium.library_sha256) {
        throw 'Prepared libsodium changed before compilation.'
    }
    $env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = '-Ctarget-feature=+crt-static'
    foreach ($SodiumOverride in @('SODIUM_USE_PKG_CONFIG', 'SODIUM_SHARED', 'SODIUM_STATIC')) {
        Set-BirdeskProcessVariable $SodiumOverride $null
    }
    $env:SODIUM_LIB_DIR = $Sodium.lib_dir
    $NativeDependencies = Get-Content (Join-Path $Output 'native-dependencies.json') -Raw | ConvertFrom-Json
    function Sign-BirdeskFile([string]$Path) {
        Invoke-BirdeskSignFile $Path $Signer
    }
    Push-Location $Client
    $InClient = $true
    Copy-Item 'res/icon.png' 'flutter/assets/icon.png' -Force
    cargo build --locked --release --lib --jobs $Jobs --features $Features
    if ($LASTEXITCODE -ne 0) { throw 'Rust native client compilation failed' }
    Push-Location flutter
    try {
        flutter pub get
        if ($LASTEXITCODE -ne 0) { throw 'Flutter dependency resolution failed' }
        $ApiUrl = [Environment]::GetEnvironmentVariable('BIRDESK_API_URL')
        $PrivacyUrl = if ($ApiUrl) { "$($ApiUrl.TrimEnd('/'))/privacy" } else { 'https://rd.bisped.net/privacy.php' }
        flutter build windows --release "--dart-define=BIRDESK_PRIVACY_URL=$PrivacyUrl" "--dart-define=BIRDESK_APP_VERSION=$AppVersion"
        if ($LASTEXITCODE -ne 0) { throw 'Flutter Windows compilation failed' }
    } finally { Pop-Location }
    $Payload = Join-Path $Client 'flutter/build/windows/x64/runner/Release'
    Assert-BirdeskWindowsVersion (Join-Path $Payload 'birdesk.exe') $AppVersion
    if ($Signer) {
        # Both editions use the same incremental Flutter cache. Keep signatures out of it.
        $TempRoot = [IO.Directory]::CreateDirectory((Join-Path $Repo 'runtime/tmp')).FullName
        $StagedPayload = Join-Path $TempRoot ('client-sign-' + [Guid]::NewGuid().ToString('N'))
        if (Get-ChildItem -LiteralPath $Payload -Recurse -Force -Attributes ReparsePoint) {
            throw 'Unexpected link in Flutter output.'
        }
        Copy-Item -LiteralPath $Payload -Destination $StagedPayload -Recurse
        $Payload = $StagedPayload
    }
    Copy-Item $Sodium.license_path (Join-Path $Payload 'libsodium.LICENSE') -Force
    Copy-Item (Join-Path $Output 'native-dependencies.json') $Payload -Force
    $VirtualDisplay = Join-Path $Client 'target/release/deps/dylib_virtual_display.dll'
    if (Test-Path $VirtualDisplay) { Copy-Item $VirtualDisplay $Payload -Force }
    if ($Signer) {
        foreach ($File in (Get-ChildItem $Payload -File -Recurse -Force | Where-Object { $_.Extension -in '.exe','.dll' })) {
            if ($File.Name -ieq 'WebView2Loader.dll') {
                # Preserve the signature supplied by Microsoft with the SDK.
                $Vendor = Get-AuthenticodeSignature -LiteralPath $File.FullName
                if ($Vendor.Status -ne 'Valid' -or -not $Vendor.TimeStamperCertificate -or
                    $Vendor.SignerCertificate.GetNameInfo('SimpleName',$false) -cne 'Microsoft Corporation') {
                    throw 'Microsoft WebView2 loader verification failed.'
                }
                continue
            }
            Sign-BirdeskFile $File.FullName
        }
    }
    Push-Location libs/portable
    try {
        python -m pip install --requirement requirements.txt
        if ($LASTEXITCODE -ne 0) { throw 'Portable packer Python dependencies failed' }
        python generate.py -f $Payload -o . -e (Join-Path $Payload 'birdesk.exe')
        if ($LASTEXITCODE -ne 0) { throw 'Portable executable packing failed' }
    } finally { Pop-Location }
    $Suffix = if ($Mode -eq 'Production') { 'release-candidate' } else { 'UNSIGNED-DEVELOPMENT' }
    $Version = $AppVersion
    $Final = Join-Path $Output "birdesk-$($Edition.ToLowerInvariant())-$Version-windows-x64-$Suffix.exe"
    Copy-Item 'target/release/rustdesk-portable-packer.exe' $Final -Force
    Assert-BirdeskWindowsVersion $Final $AppVersion
    Sign-BirdeskFile $Final
    $Hash = (Get-FileHash $Final -Algorithm SHA256).Hash.ToLowerInvariant()
    @{file=(Split-Path -Leaf $Final);edition=$env:BIRDESK_EDITION;native_features=$Features;native_dependencies=$NativeDependencies;sha256=$Hash;signed=($Mode -eq 'Production');windows_acceptance='pending';production_released=$false} |
        ConvertTo-Json | Set-Content (Join-Path $Output 'artifact.json')
    Write-Output "Built $(Split-Path -Leaf $Final). Production release still requires acceptance of this exact SHA256."
} finally {
    if ($InClient) { Pop-Location }
    try { Close-BirdeskSigner $Signer } finally {
        foreach ($Name in $SigningEnvironment.Keys) { Set-BirdeskProcessVariable $Name $SigningEnvironment[$Name] }
        if ($StagedPayload -and (Test-Path -LiteralPath $StagedPayload)) {
            $Resolved = (Resolve-Path -LiteralPath $StagedPayload).Path
            if ((Split-Path $Resolved -Parent) -ne $TempRoot -or (Split-Path $Resolved -Leaf) -cnotmatch '^client-sign-[a-f0-9]{32}$') {
                throw 'Unexpected client staging directory.'
            }
            Remove-Item -LiteralPath $Resolved -Recurse -Force
        }
    }
}
