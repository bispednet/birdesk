# SPDX-License-Identifier: MIT
# No external file can be selected. A cloud signature requires the explicit -Sign switch.
[CmdletBinding()]
param([switch]$Sign)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'signing-common.ps1')
if (-not [Environment]::Is64BitProcess -or [Environment]::OSVersion.Platform -ne 'Win32NT') {
    throw 'Use an x64 Windows PowerShell process.'
}
$Config = Get-BirdeskSigningConfig 'Production'
if ($Config.Errors.Count) { throw ($Config.Errors -join "`n") }
if ($Config.Method -ne 'AzureArtifactSigning') { throw 'This check requires Azure Artifact Signing.' }
$Compiler = Join-Path $env:SystemRoot 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (-not (Test-Path -LiteralPath $Compiler -PathType Leaf)) { throw 'Missing .NET Framework x64 compiler.' }
$Signer = $null
$Saved = @{}
$TempRoot = Join-Path (Split-Path -Parent $PSScriptRoot) 'runtime/tmp'
$Probe = Join-Path $TempRoot ('signing-probe-' + [Guid]::NewGuid().ToString('N'))
try {
    $Signer = Initialize-BirdeskSigner 'Production'
    foreach ($Name in (@(Get-BirdeskSigningEnvNames) + @('TEMP','TMP'))) {
        $Saved[$Name] = [Environment]::GetEnvironmentVariable($Name,'Process')
        [Environment]::SetEnvironmentVariable($Name,$null,'Process')
    }
    $null = New-Item -ItemType Directory -Path $Probe
    $env:TEMP = $Probe
    $env:TMP = $Probe
    $Source = Join-Path $Probe 'SignatureTest.cs'
    $Binary = Join-Path $Probe 'Bisped-Signature-Test.exe'
    [IO.File]::WriteAllText($Source, @'
using System;
using System.Reflection;
[assembly: AssemblyTitle("BISP&D Authenticode verification sample")]
public static class SignatureTest {
    public static void Main() { Console.WriteLine("BISP&D - Authenticode test only."); }
}
'@)
    & $Compiler /nologo /noconfig /platform:x64 /target:exe /optimize+ /debug- "/out:$Binary" $Source
    if ($LASTEXITCODE -ne 0 -or (Get-AuthenticodeSignature -LiteralPath $Binary).Status -ne 'NotSigned') {
        throw 'Could not produce the unsigned test application.'
    }
    if ($Sign) {
        Invoke-BirdeskSignFile -Path $Binary -Signer $Signer
        $Signature = Get-AuthenticodeSignature -LiteralPath $Binary
        [pscustomobject]@{
            Status = $Signature.Status.ToString()
            Publisher = $Signature.SignerCertificate.GetNameInfo('SimpleName',$false)
            Timestamp = ($null -ne $Signature.TimeStamperCertificate)
            SHA256 = (Get-FileHash -LiteralPath $Binary -Algorithm SHA256).Hash
            Path = $Binary
        }
    } else {
        Write-Output 'Local preflight passed. No cloud request or signature was made.'
    }
} finally {
    try { Close-BirdeskSigner $Signer } finally {
        foreach ($Name in $Saved.Keys) { [Environment]::SetEnvironmentVariable($Name,$Saved[$Name],'Process') }
        if (-not $Sign -and (Test-Path -LiteralPath $Probe)) {
            $Resolved = (Resolve-Path -LiteralPath $Probe).Path
            if ((Split-Path $Resolved -Parent) -ne $TempRoot -or (Split-Path $Resolved -Leaf) -cnotmatch '^signing-probe-[a-f0-9]{32}$') {
                throw 'Unexpected probe directory.'
            }
            Remove-Item -LiteralPath $Resolved -Recurse -Force
        }
    }
}
