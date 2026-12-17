# SPDX-License-Identifier: MIT
# Portable packaging tests use synthetic PE headers, never real executables/data.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot '../windows-version.ps1')
$Tokens = $null
$Errors = $null
$Path = Join-Path $PSScriptRoot '../build-windows-downloads.ps1'
$Ast = [System.Management.Automation.Language.Parser]::ParseFile($Path,[ref]$Tokens,[ref]$Errors)
if ($Errors.Count) { throw ($Errors.Message -join "`n") }
foreach ($Name in @('Get-Digest','Assert-WindowsPe','Assert-CleanStore')) {
    $Function = $Ast.Find({param($Node) $Node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $Node.Name -eq $Name},$true)
    Invoke-Expression $Function.Extent.Text
}
$ServerPath = Join-Path $PSScriptRoot '../build-server.ps1'
$Ast = [System.Management.Automation.Language.Parser]::ParseFile($ServerPath,[ref]$Tokens,[ref]$Errors)
if ($Errors.Count) { throw ($Errors.Message -join "`n") }
foreach ($Name in @('Get-Hash','Assert-NativePe64','Get-IntegratedTechnician','Set-PackagedServiceHash','Save-BirdeskStandaloneServer')) {
    $Function = $Ast.Find({param($Node) $Node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $Node.Name -eq $Name},$true)
    Invoke-Expression $Function.Extent.Text
}
# The fake PE has no signature block. Model Authenticode results independently of the packaging checks.
function Get-AuthenticodeSignature([string]$LiteralPath) {
    if ($LiteralPath -cne $Portable) { throw 'Signature check received an unexpected input.' }
    return @{Status=$SignatureStatus}
}
function Rejects([scriptblock]$Action) {
    $Rejected = $false
    try { & $Action } catch { $Rejected = $true }
    if (-not $Rejected) { throw 'Expected a packaging rejection.' }
}
function FakePe([string]$Path,[bool]$X64) {
    $Bytes = New-Object byte[] 256
    [BitConverter]::GetBytes([uint16]0x5a4d).CopyTo($Bytes,0)
    [BitConverter]::GetBytes([uint32]0x80).CopyTo($Bytes,0x3c)
    [BitConverter]::GetBytes([uint32]0x4550).CopyTo($Bytes,0x80)
    $Machine = if ($X64) { 0x8664 } else { 0x14c }
    $Magic = if ($X64) { 0x20b } else { 0x10b }
    [BitConverter]::GetBytes([uint16]$Machine).CopyTo($Bytes,0x84)
    [BitConverter]::GetBytes([uint16]$Magic).CopyTo($Bytes,0x98)
    [IO.File]::WriteAllBytes($Path,$Bytes)
}
$Temp = Join-Path ([IO.Path]::GetTempPath()) ('birdesk-package-test-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory $Temp
try {
    $InstallScript = Join-Path $Temp 'manage-native.ps1'
    $Upstream = (Get-Content (Join-Path $PSScriptRoot '../dependencies/winsw.json') -Raw | ConvertFrom-Json).sha256
    $Packaged = 'b' * 64
    $Template = Join-Path $PSScriptRoot '../../infra/deploy/windows/manage-native.ps1'
    Copy-Item -LiteralPath $Template -Destination $InstallScript
    Rejects { Set-PackagedServiceHash $InstallScript $Upstream $Upstream }
    Rejects { Set-PackagedServiceHash $InstallScript ('a' * 64) $Packaged }
    Set-PackagedServiceHash $InstallScript $Upstream $Packaged
    if ([IO.File]::ReadAllText($InstallScript) -cne [IO.File]::ReadAllText((Resolve-Path $Template).Path).Replace($Upstream,$Packaged)) {
        throw 'Service verification must pin the final signed wrapper without changing any other checks.'
    }
    Rejects { Set-PackagedServiceHash $InstallScript $Upstream $Packaged }
    $Pe = Join-Path $Temp 'synthetic.exe'
    FakePe $Pe $true
    foreach ($Case in @(@('2.0.0-rc.21','2.0.0.21'), @('3.12.45-rc.22+lab.2','3.12.45.22'), @('3.1.9','3.1.9.0'))) {
        if ((Get-BirdeskWindowsVersion $Case[0]) -cne $Case[1]) { throw 'Incorrect suite version fields.' }
    }
    foreach ($Invalid in @('1.2','1.2.3-rc.x','2.0.0-rc.65536','65536.0.0','1.2.3"')) {
        Rejects { Get-BirdeskWindowsVersion $Invalid }
    }
    Rejects { Assert-BirdeskWindowsVersion $Pe '2.0.0-rc.21' }
    # Remaining fake executables model valid or stale resources without
    # relying on a previously built portable being present on the test PC.
    $script:ResourceVersion = '2.0.0-rc.10'
    function Assert-BirdeskWindowsVersion([string]$Path,[string]$Version) {
        if ($Version -cne $script:ResourceVersion) { throw 'Stale product version.' }
    }
    Assert-WindowsPe $Pe $true
    FakePe $Pe $false
    Assert-WindowsPe $Pe $false
    Rejects { Assert-WindowsPe $Pe $true }
    $ServerStage = Join-Path $Temp 'server-stage'
    $ServerOut = Join-Path $Temp 'local-only'
    $null = [IO.Directory]::CreateDirectory($ServerStage)
    $null = [IO.Directory]::CreateDirectory($ServerOut)
    $ServerFile = 'BirdeskServer-Setup-2.0.0-test-windows-x64-UNSIGNED-DEVELOPMENT.exe'
    $Server = @{file=$ServerFile;product='server';data_included=$false;signed=$false;sha256='0'*64}
    Copy-Item -LiteralPath $Pe -Destination (Join-Path $ServerStage $ServerFile)
    Rejects { Save-BirdeskStandaloneServer $ServerStage $ServerOut $Server '2.0.0-test' 'Development' }
    $Server.sha256 = Get-Digest $Pe
    Rejects { Save-BirdeskStandaloneServer $ServerStage $ServerOut $Server '2.0.0-test' 'Production' }
    $Server.data_included = $true
    Rejects { Save-BirdeskStandaloneServer $ServerStage $ServerOut $Server '2.0.0-test' 'Development' }
    $Server.data_included = $false
    Save-BirdeskStandaloneServer $ServerStage $ServerOut $Server '2.0.0-test' 'Development'
    $Local = Join-Path $ServerOut 'server'
    $Saved = Get-Content -LiteralPath (Join-Path $Local 'artifacts-2.0.0-test-Server-Development.json') -Raw | ConvertFrom-Json
    if (@(Get-ChildItem -LiteralPath $ServerOut -File).Count -or
        $Saved.artifacts[0].sha256 -cne $Server.sha256 -or
        (Get-Digest (Join-Path $Local $ServerFile)) -cne $Server.sha256) {
        throw 'Server must stay byte-identical and outside the classic download set.'
    }
    [IO.File]::WriteAllText($Pe,'not an executable')
    Rejects { Assert-WindowsPe $Pe $false }
    $Payload = Join-Path $Temp 'store'
    $null = New-Item -ItemType Directory $Payload
    $Version = '2.0.0-rc.10'
    $PortableName = "birdesk-technician-$Version-windows-x64-UNSIGNED-DEVELOPMENT.exe"
    $Portable = Join-Path $Temp $PortableName
    $RecordPath = Join-Path $Temp 'artifact.json'
    $SignatureStatus = 'NotSigned'
    FakePe $Portable $true
    $Digest = Get-Digest $Portable
    $OtherDigest = 'f' * 64
    $Record = @{edition='technician';file=$PortableName;sha256=$Digest;signed=$false;native_features='flutter,hwcodec'}
    [IO.File]::WriteAllText($RecordPath,($Record | ConvertTo-Json))
    $Technician = Get-IntegratedTechnician $Portable $Digest $Version 'Development'
    $script:ResourceVersion = '1.5.3'
    Rejects { Get-IntegratedTechnician $Portable $Digest $Version 'Development' }
    $PatchVersion = '2.0.0-rc.11'
    $Reused = Get-IntegratedTechnician $Portable $Digest $PatchVersion 'Development' $Version
    $script:ResourceVersion = $Version
    if ($Reused.version -cne $Version -or $Reused.sha256 -cne $Digest -or $Reused.source_file -cne $PortableName) {
        throw 'A Store-only update must preserve the actual Technician version, digest and source file.'
    }
    Rejects { Get-IntegratedTechnician $Portable $Digest $PatchVersion 'Development' }
    Rejects { Get-IntegratedTechnician $Portable $Digest $PatchVersion 'Development' '2.0.0-rc.9' }
    Rejects { Get-IntegratedTechnician $Portable $OtherDigest $PatchVersion 'Development' $Version }
    Rejects { Get-IntegratedTechnician $Portable $Digest "$PatchVersion+lab" 'Development' $Version }
    Rejects { Get-IntegratedTechnician $Portable $Digest $PatchVersion 'Production' $Version }
    Rejects { Get-IntegratedTechnician $Portable '' $Version 'Development' }
    Rejects { Get-IntegratedTechnician '' $Digest $Version 'Development' }
    Rejects { Get-IntegratedTechnician $Portable $OtherDigest $Version 'Development' }
    Rejects { Get-IntegratedTechnician $Portable $Digest '2.0.0-rc.9' 'Development' }
    Rejects { Get-IntegratedTechnician $Portable $Digest $Version 'Production' }
    $SignatureStatus = 'Valid'
    Rejects { Get-IntegratedTechnician $Portable $Digest $Version 'Development' }
    $SignatureStatus = 'NotSigned'
    foreach ($Alteration in @(@{edition='lite'},@{file='birdesk-lite.exe'},@{sha256=$OtherDigest},@{signed=$true},@{native_features='flutter,hwcodec,birdesk-lite'})) {
        $Changed = $Record.Clone()
        foreach ($Key in $Alteration.Keys) { $Changed[$Key]=$Alteration[$Key] }
        [IO.File]::WriteAllText($RecordPath,($Changed | ConvertTo-Json))
        Rejects { Get-IntegratedTechnician $Portable $Digest $Version 'Development' }
    }
    FakePe $Portable $false
    $Record.sha256=Get-Digest $Portable
    [IO.File]::WriteAllText($RecordPath,($Record | ConvertTo-Json))
    Rejects { Get-IntegratedTechnician $Portable $Record.sha256 $Version 'Development' }
    FakePe $Portable $true
    Rejects { Get-IntegratedTechnician $Portable $Record.sha256 $Version 'Development' }
    $Record.sha256=$Digest
    [IO.File]::WriteAllText($RecordPath,($Record | ConvertTo-Json))
    # A Valid status alone cannot admit a portable signed by a different publisher.
    $UnsignedPortable = $Portable
    $Portable = Join-Path $Temp "birdesk-technician-$Version-windows-x64-release-candidate.exe"
    FakePe $Portable $true
    $SignedRecord = $Record.Clone()
    $SignedRecord.file = Split-Path -Leaf $Portable
    $SignedRecord.signed = $true
    $SignatureStatus = 'Valid'
    [IO.File]::WriteAllText($RecordPath,($SignedRecord | ConvertTo-Json))
    $script:VerifiedPortable = $false
    function Assert-BirdeskAzureSignature([string]$Path, [string]$SignTool) {
        if ($Path -cne $Portable -or $SignTool -cne 'expected') { throw 'Mismatched publisher verification.' }
        $script:VerifiedPortable = $true
    }
    Rejects { Get-IntegratedTechnician $Portable $Digest $Version 'Production' '' 'unexpected' }
    $null = Get-IntegratedTechnician $Portable $Digest $Version 'Production' '' 'expected'
    if (-not $script:VerifiedPortable) { throw 'Publisher verification skipped.' }
    $Portable = $UnsignedPortable
    $SignatureStatus = 'NotSigned'
    [IO.File]::WriteAllText($RecordPath,($Record | ConvertTo-Json))
    $Files = @{}
    foreach ($Name in @('SmartAssist.exe','smartassist-store.exe','smartassist-tool.exe','BirdeskService.exe','WinSW.LICENSE.txt','WebView2.LICENSE.txt','libsodium.LICENSE','LICENSE','NOTICE','MIT.txt','native-common.ps1','manage-native.ps1','README.md','smartassist.ico')) {
        $File = Join-Path $Payload $Name
        [IO.File]::WriteAllText($File,'synthetic packaging fixture')
        $Files[$Name] = Get-Digest $File
    }
    $IntegratedName = 'Birdesk-Technician-Integrated.exe'
    $Integrated = Join-Path $Payload $IntegratedName
    $Binaries = @{}
    $Manifest = @{product='store';source_version=$Version;authenticode=$false;data_included=$false;database_initialization='first-start';files=$Files;binaries=$Binaries}
    $ManifestPath = Join-Path $Payload 'runtime-manifest.json'
    [IO.File]::WriteAllText($ManifestPath,($Manifest | ConvertTo-Json -Depth 5))
    Rejects { Assert-CleanStore $Payload $Digest $Version 'Development' }
    Copy-Item -LiteralPath $Portable -Destination $Integrated
    $Binaries[$IntegratedName] = $Technician
    $Files[$IntegratedName] = Get-Digest $Integrated
    [IO.File]::WriteAllText($ManifestPath,($Manifest | ConvertTo-Json -Depth 5))
    Assert-CleanStore $Payload $Digest $Version 'Development'
    Rejects { Assert-CleanStore $Payload $OtherDigest $Version 'Development' }
    Rejects { Assert-CleanStore $Payload $Digest $Version 'Production' }
    Rejects { Assert-CleanStore $Payload $Digest '2.0.0-rc.9' 'Development' }
    [IO.File]::AppendAllText($Integrated,'synthetic mismatch')
    Rejects { Assert-CleanStore $Payload $Digest $Version 'Development' }
    $Files[$IntegratedName] = Get-Digest $Integrated
    $Technician.sha256 = $Files[$IntegratedName]
    [IO.File]::WriteAllText($ManifestPath,($Manifest | ConvertTo-Json -Depth 5))
    Rejects { Assert-CleanStore $Payload $Digest $Version 'Development' }
    Copy-Item -LiteralPath $Portable -Destination $Integrated -Force
    $Technician.sha256 = $Digest
    $Files[$IntegratedName] = $Digest
    [IO.File]::WriteAllText($ManifestPath,($Manifest | ConvertTo-Json -Depth 5))
    Assert-CleanStore $Payload $Digest $Version 'Development'
    $Leak = Join-Path $Payload 'customer-data.db'
    [IO.File]::WriteAllText($Leak,'synthetic extra file')
    Rejects { Assert-CleanStore $Payload $Digest $Version 'Development' }
    Remove-Item -LiteralPath $Leak
    $Readme = Join-Path $Payload 'README.md'
    [IO.File]::WriteAllText($Readme,"SQLite format 3`0synthetic data")
    $Files['README.md'] = Get-Digest $Readme
    [IO.File]::WriteAllText($ManifestPath,($Manifest | ConvertTo-Json -Depth 5))
    Rejects { Assert-CleanStore $Payload $Digest $Version 'Development' }
    Write-Output 'PASS Windows PE architecture, x86 installer bootstrap, matched Technician edition, version, signature and SHA-256, clean Store allowlist and renamed-database rejection.'
} finally { Remove-Item -LiteralPath $Temp -Recurse -Force }
