param(
    [ValidateSet('Production','Development')][string]$Mode = 'Production',
    [ValidateSet('Lite','Technician')][string]$Edition = 'Lite',
    [string]$Output = '',
    [ValidateRange(1,64)][int]$Jobs = 4
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$Repo = Split-Path -Parent $PSScriptRoot
$Client = Join-Path $Repo 'clients/native'
if (-not $Output) { $Output = Join-Path $Repo "dist/native/$($Edition.ToLowerInvariant())" }
$Output = [IO.Path]::GetFullPath($Output)
$env:BIRDESK_EDITION = $Edition.ToLowerInvariant()
$Features = if ($Edition -eq 'Lite') { 'flutter,hwcodec,birdesk-lite' } else { 'flutter,hwcodec' }
New-Item -ItemType Directory -Force $Output | Out-Null
python (Join-Path $Repo 'clients/policy/prepare.py') --edition $Edition --record (Join-Path $Output 'deployment.json')
if ($LASTEXITCODE -ne 0) { throw 'birdesk deployment preflight failed' }
if (-not (Test-Path (Join-Path $Client 'src/bridge_generated.rs'))) {
    throw 'Missing generated Flutter bridge. Run the native-windows CI workflow; it generates the pinned bridge first.'
}
if ($Mode -eq 'Production' -and (-not [Environment]::GetEnvironmentVariable('BIRDESK_SIGNING_PFX_BASE64') -or -not [Environment]::GetEnvironmentVariable('BIRDESK_SIGNING_PFX_PASSWORD'))) {
    throw 'Production signing certificate is required. No unsigned production executable will be produced.'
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
    [Environment]::SetEnvironmentVariable($SodiumOverride, $null, 'Process')
}
$env:SODIUM_LIB_DIR = $Sodium.lib_dir
$NativeDependencies = Get-Content (Join-Path $Output 'native-dependencies.json') -Raw | ConvertFrom-Json
$SigningEnvironment = @{}
foreach ($Name in @('BIRDESK_SIGNING_PFX_BASE64', 'BIRDESK_SIGNING_PFX_PASSWORD')) {
    $SigningEnvironment[$Name] = [Environment]::GetEnvironmentVariable($Name)
}
$Cert = $null
if ($Mode -eq 'Production') {
    $Cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new(
        [Convert]::FromBase64String($env:BIRDESK_SIGNING_PFX_BASE64), $env:BIRDESK_SIGNING_PFX_PASSWORD,
        [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet)
    if (-not $Cert.HasPrivateKey) { throw 'The signing certificate has no private key' }
}
# Build dependencies do not need access to the publisher's private certificate.
foreach ($Name in $SigningEnvironment.Keys) { [Environment]::SetEnvironmentVariable($Name, $null, 'Process') }
function Sign-BirdeskFile([string]$Path) {
    if ($Mode -ne 'Production') { return }
    $Result = Set-AuthenticodeSignature -FilePath $Path -Certificate $Cert -HashAlgorithm SHA256 -TimestampServer 'http://timestamp.digicert.com'
    if ($Result.Status -ne 'Valid') { throw "Authenticode signing failed for $Path" }
}
Push-Location $Client
try {
    Copy-Item 'res/icon.png' 'flutter/assets/icon.png' -Force
    cargo build --locked --release --lib --jobs $Jobs --features $Features
    if ($LASTEXITCODE -ne 0) { throw 'Rust native client compilation failed' }
    Push-Location flutter
    try {
        flutter pub get
        if ($LASTEXITCODE -ne 0) { throw 'Flutter dependency resolution failed' }
        $ApiUrl = [Environment]::GetEnvironmentVariable('BIRDESK_API_URL')
        $PrivacyUrl = if ($ApiUrl) { "$($ApiUrl.TrimEnd('/'))/privacy" } else { 'https://bisped.net' }
        flutter build windows --release "--dart-define=BIRDESK_PRIVACY_URL=$PrivacyUrl"
        if ($LASTEXITCODE -ne 0) { throw 'Flutter Windows compilation failed' }
    } finally { Pop-Location }
    $Payload = Join-Path $Client 'flutter/build/windows/x64/runner/Release'
    if (-not (Test-Path (Join-Path $Payload 'birdesk.exe'))) { throw 'Expected birdesk executable missing' }
    Copy-Item $Sodium.license_path (Join-Path $Payload 'libsodium.LICENSE') -Force
    Copy-Item (Join-Path $Output 'native-dependencies.json') $Payload -Force
    $VirtualDisplay = Join-Path $Client 'target/release/deps/dylib_virtual_display.dll'
    if (Test-Path $VirtualDisplay) { Copy-Item $VirtualDisplay $Payload -Force }
    Get-ChildItem $Payload -File -Recurse | Where-Object { $_.Extension -in '.exe','.dll' } | ForEach-Object { Sign-BirdeskFile $_.FullName }
    Push-Location libs/portable
    try {
        python -m pip install --requirement requirements.txt
        if ($LASTEXITCODE -ne 0) { throw 'Portable packer Python dependencies failed' }
        python generate.py -f $Payload -o . -e (Join-Path $Payload 'birdesk.exe')
        if ($LASTEXITCODE -ne 0) { throw 'Portable executable packing failed' }
    } finally { Pop-Location }
    $Suffix = if ($Mode -eq 'Production') { 'release-candidate' } else { 'UNSIGNED-DEVELOPMENT' }
    $Version = (Get-Content (Join-Path $Repo 'package.json') -Raw | ConvertFrom-Json).version
    $Final = Join-Path $Output "birdesk-$($Edition.ToLowerInvariant())-$Version-windows-x64-$Suffix.exe"
    Copy-Item 'target/release/rustdesk-portable-packer.exe' $Final -Force
    Sign-BirdeskFile $Final
    $Hash = (Get-FileHash $Final -Algorithm SHA256).Hash.ToLowerInvariant()
    @{file=(Split-Path -Leaf $Final);edition=$env:BIRDESK_EDITION;native_features=$Features;native_dependencies=$NativeDependencies;sha256=$Hash;signed=($Mode -eq 'Production');windows_acceptance='pending';production_released=$false} |
        ConvertTo-Json | Set-Content (Join-Path $Output 'artifact.json')
    Write-Output "Built $(Split-Path -Leaf $Final). Production release still requires acceptance of this exact SHA256."
} finally {
    Pop-Location
    if ($null -ne $Cert) { $Cert.Dispose() }
    foreach ($Name in $SigningEnvironment.Keys) { [Environment]::SetEnvironmentVariable($Name, $SigningEnvironment[$Name], 'Process') }
}
