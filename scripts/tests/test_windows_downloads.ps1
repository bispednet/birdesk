# SPDX-License-Identifier: MIT
# Portable packaging tests use synthetic PE headers, never real executables/data.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$Tokens = $null
$Errors = $null
$Path = Join-Path $PSScriptRoot '../build-windows-downloads.ps1'
$Ast = [System.Management.Automation.Language.Parser]::ParseFile($Path,[ref]$Tokens,[ref]$Errors)
if ($Errors.Count) { throw ($Errors.Message -join "`n") }
foreach ($Name in @('Get-Digest','Assert-WindowsPe','Assert-CleanStore')) {
    $Function = $Ast.Find({param($Node) $Node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $Node.Name -eq $Name},$true)
    Invoke-Expression $Function.Extent.Text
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
    $Pe = Join-Path $Temp 'synthetic.exe'
    FakePe $Pe $true
    Assert-WindowsPe $Pe $true
    FakePe $Pe $false
    Assert-WindowsPe $Pe $false
    Rejects { Assert-WindowsPe $Pe $true }
    [IO.File]::WriteAllText($Pe,'not an executable')
    Rejects { Assert-WindowsPe $Pe $false }
    $Payload = Join-Path $Temp 'store'
    $null = New-Item -ItemType Directory $Payload
    $Files = @{}
    foreach ($Name in @('SmartAssist.exe','smartassist-store.exe','smartassist-tool.exe','BirdeskService.exe','WinSW.LICENSE.txt','WebView2.LICENSE.txt','libsodium.LICENSE','LICENSE','NOTICE','MIT.txt','native-common.ps1','manage-native.ps1','README.md','smartassist.ico')) {
        $File = Join-Path $Payload $Name
        [IO.File]::WriteAllText($File,'synthetic packaging fixture')
        $Files[$Name] = Get-Digest $File
    }
    $Manifest = @{product='store';data_included=$false;database_initialization='first-start';files=$Files}
    $ManifestPath = Join-Path $Payload 'runtime-manifest.json'
    [IO.File]::WriteAllText($ManifestPath,($Manifest | ConvertTo-Json -Depth 5))
    Assert-CleanStore $Payload
    $Leak = Join-Path $Payload 'customer-data.db'
    [IO.File]::WriteAllText($Leak,'synthetic extra file')
    Rejects { Assert-CleanStore $Payload }
    Remove-Item -LiteralPath $Leak
    $Readme = Join-Path $Payload 'README.md'
    [IO.File]::WriteAllText($Readme,"SQLite format 3`0synthetic data")
    $Files['README.md'] = Get-Digest $Readme
    [IO.File]::WriteAllText($ManifestPath,($Manifest | ConvertTo-Json -Depth 5))
    Rejects { Assert-CleanStore $Payload }
    Write-Output 'PASS Windows PE architecture, x86 installer bootstrap, clean Store allowlist and renamed-database rejection.'
} finally { Remove-Item -LiteralPath $Temp -Recurse -Force }
