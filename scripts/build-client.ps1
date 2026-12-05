param(
    [ValidateSet('Production','Development')][string]$Mode = 'Production',
    [ValidateSet('Lite','Technician')][string]$Edition = 'Lite'
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$Repo = Split-Path -Parent $PSScriptRoot
$Client = Join-Path $Repo 'clients/native'
$Output = Join-Path $Repo "dist/native/$($Edition.ToLowerInvariant())"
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
$Cert = $null
if ($Mode -eq 'Production') {
    $Cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new(
        [Convert]::FromBase64String($env:BIRDESK_SIGNING_PFX_BASE64), $env:BIRDESK_SIGNING_PFX_PASSWORD,
        [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet)
    if (-not $Cert.HasPrivateKey) { throw 'The signing certificate has no private key' }
}
function Sign-BirdeskFile([string]$Path) {
    if ($Mode -ne 'Production') { return }
    $Result = Set-AuthenticodeSignature -FilePath $Path -Certificate $Cert -HashAlgorithm SHA256 -TimestampServer 'http://timestamp.digicert.com'
    if ($Result.Status -ne 'Valid') { throw "Authenticode signing failed for $Path" }
}
Push-Location $Client
try {
    Copy-Item 'res/icon.png' 'flutter/assets/icon.png' -Force
    cargo build --locked --release --lib --features $Features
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
    @{file=(Split-Path -Leaf $Final);edition=$env:BIRDESK_EDITION;native_features=$Features;sha256=$Hash;signed=($Mode -eq 'Production');windows_acceptance='pending';production_released=$false} |
        ConvertTo-Json | Set-Content (Join-Path $Output 'artifact.json')
    Write-Output "Built $(Split-Path -Leaf $Final). Production release still requires acceptance of this exact SHA256."
} finally {
    Pop-Location
    if ($null -ne $Cert) { $Cert.Dispose() }
}
