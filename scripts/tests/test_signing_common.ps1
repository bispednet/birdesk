# SPDX-License-Identifier: MIT
# Offline tests. The only process launched is this synthetic environment probe.
param([string]$CredentialProbe)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($CredentialProbe) {
    if ($env:BIRDESK_AZURE_SIGNING_ACCOUNT -or $env:BIRDESK_SIGNING_PFX_PASSWORD -or $env:AZURE_TOKEN_CREDENTIALS) { exit 21 }
    if ($CredentialProbe -eq 'Verify') {
        if ($env:AZURE_CLIENT_SECRET -or $env:AZURE_FEDERATED_TOKEN_FILE -or $env:AZURE_CONFIG_DIR) { exit 22 }
    } elseif ($CredentialProbe -eq 'EnvironmentCredential') {
        if ($env:AZURE_CONFIG_DIR -or -not $env:AZURE_CLIENT_SECRET -or
            -not $env:AZURE_TENANT_ID -or -not $env:AZURE_CLIENT_ID -or $env:AZURE_FEDERATED_TOKEN_FILE) { exit 23 }
    } elseif ($CredentialProbe -eq 'AzureCliCredential') {
        if (-not $env:AZURE_CONFIG_DIR -or $env:AZURE_CLIENT_SECRET -or $env:AZURE_FEDERATED_TOKEN_FILE -or
            $env:AZURE_LOGGING_ENABLE_LOG_FILE -cne 'false' -or $env:AZURE_CORE_COLLECT_TELEMETRY -cne 'no') { exit 25 }
    } elseif ($CredentialProbe -eq 'WorkloadIdentityCredential') {
        if ($env:AZURE_CONFIG_DIR -or $env:AZURE_CLIENT_SECRET -or -not $env:AZURE_FEDERATED_TOKEN_FILE -or
            -not $env:AZURE_CLIENT_ID -or -not $env:AZURE_TENANT_ID) { exit 26 }
    } elseif ($CredentialProbe -eq 'Reject') {
        [Console]::Error.WriteLine('probe-stderr')
        exit 2
    } else { exit 24 }
    Write-Output 'probe-stdout'
    exit 0
}

$Repository = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
. (Join-Path $Repository 'scripts/signing-common.ps1')
$Runner = ${function:Invoke-BirdeskAzureSignTool}
$Temp = Join-Path $Repository ('runtime/tmp/signing fixture ' + [Guid]::NewGuid().ToString('N'))
$Dll = Join-Path $Temp 'Azure.CodeSigning.Dlib.dll'
$RuntimeConfig = Join-Path $Temp 'Azure.CodeSigning.Dlib.runtimeconfig.json'
$TestFile = Join-Path $Temp 'Synthetic test.exe'
$TestCli = Join-Path $Temp 'az.cmd'
$TestTool = Join-Path $Temp 'mock-sign-tool.exe'
$HostShell = (Get-Process -Id $PID).Path
$Original = @{PATH = $env:PATH}
foreach ($Name in Get-BirdeskSigningEnvNames) { $Original[$Name] = [Environment]::GetEnvironmentVariable($Name) }

function Assert-True([bool]$Value, [string]$Label) { if (-not $Value) { throw "Failed: $Label" } }
function Assert-Rejected([scriptblock]$Action, [string]$Label) {
    $Rejected = $false
    try { $null = & $Action } catch { $Rejected = $true }
    Assert-True $Rejected $Label
}
function Reset-Fixture {
    foreach ($Key in Get-BirdeskSigningEnvNames) {
        Set-BirdeskProcessVariable $Key $null
        Assert-True (-not (Test-Path -LiteralPath "Env:$Key")) 'variable removed rather than set to an empty string'
    }
}
function Set-Fixture {
    Reset-Fixture
    $env:BIRDESK_AZURE_SIGNING_ENDPOINT = 'https://test.codesigning.azure.net'
    $env:BIRDESK_AZURE_SIGNING_ACCOUNT = 'sample-account'
    $env:BIRDESK_AZURE_SIGNING_PROFILE = 'sample-profile'
    $env:BIRDESK_AZURE_SIGNING_DLIB = $Dll
}
function Resolve-BirdeskSignToolPath([switch]$Azure) { return $TestTool }
function Invoke-BirdeskAzureSignTool([string]$SignTool, [string[]]$Arguments, $Signer = $null) {
    Assert-True ($SignTool -ceq $TestTool) 'mock sign tool path'
    $script:Calls.Add($Arguments)
    if ($script:Failure -eq $Arguments[0]) { throw 'Synthetic tool failure.' }
}
function Get-AuthenticodeSignature([string]$LiteralPath) {
    if ($LiteralPath -eq $Dll) {
        return [pscustomobject]@{
            Status = $script:DlibStatus
            SignerCertificate = [pscustomobject]@{
                SubjectName = [Security.Cryptography.X509Certificates.X500DistinguishedName]::new($script:DlibSubject)
            }
        }
    }
    Assert-True ($LiteralPath -eq $TestFile) 'verified the intended file'
    $Subject = [Security.Cryptography.X509Certificates.X500DistinguishedName]::new($script:Subject)
    return [pscustomobject]@{
        Status = $script:Status
        SignerCertificate = [pscustomobject]@{ SubjectName = $Subject }
        TimeStamperCertificate = $script:Timestamp
    }
}

$Signer = $null
$script:DlibStatus = 'Valid'
$script:DlibSubject = 'CN=Microsoft Corporation, C=US'
$script:Status = 'Valid'
$script:Timestamp = [object]::new()
$script:Subject = 'CN=BISP&D S.R.L., O=Sample, C=IT'
$script:Failure = ''
$script:Calls = [Collections.Generic.List[object]]::new()
try {
    $null = New-Item -ItemType Directory -Path $Temp
    $env:PATH = "$Temp;$env:PATH"
    [IO.File]::WriteAllText($TestCli, '@exit /b 93')
    [IO.File]::WriteAllText($TestFile, 'Synthetic fixture only')
    $Bytes = [byte[]]::new(128)
    $Bytes[0]=77; $Bytes[1]=90; $Bytes[60]=80; $Bytes[80]=80; $Bytes[81]=69; $Bytes[84]=100; $Bytes[85]=134
    [IO.File]::WriteAllBytes($Dll, $Bytes)
    Reset-Fixture
    Assert-True ((Get-BirdeskSigningConfig Development).Method -eq 'None') 'unsigned development'
    Assert-Rejected { Initialize-BirdeskSigner Production } 'no credentials'
    $env:BIRDESK_SIGNING_PFX_BASE64 = 'not-a-certificate'
    $env:BIRDESK_SIGNING_PFX_PASSWORD = [Guid]::NewGuid().ToString('N')
    $PfxConfig = Get-BirdeskSigningConfig Production
    Assert-True ($PfxConfig.Method -eq 'Pfx' -and -not $PfxConfig.PfxBase64 -and -not $PfxConfig.PfxPassword) 'legacy PFX without exposing secret values'
    Reset-Fixture
    $env:BIRDESK_SIGNING_THUMBPRINT = 'invalid'
    Assert-True ((Get-BirdeskSigningConfig Production).Method -eq 'Thumbprint') 'legacy thumbprint'
    Set-Fixture
    Assert-Rejected { Initialize-BirdeskSigner Production } 'missing runtimeconfig'
    [IO.File]::WriteAllText($RuntimeConfig, '{"runtimeOptions":{"framework":{"name":"Microsoft.NETCore.App","version":"10.0.0"}}}')
    $script:DlibStatus = 'NotSigned'
    Assert-Rejected { Initialize-BirdeskSigner Production } 'unsigned Dlib'
    $script:DlibStatus = 'Valid'
    $script:DlibSubject = 'CN=Other, O=Microsoft Corporation, C=US'
    Assert-Rejected { Initialize-BirdeskSigner Production } 'wrong Dlib publisher'
    $script:DlibSubject = 'CN=Microsoft Corporation, C=US'
    $Bytes[84]=76; $Bytes[85]=1
    [IO.File]::WriteAllBytes($Dll, $Bytes)
    Assert-Rejected { Initialize-BirdeskSigner Production } 'wrong Dlib architecture'
    $Bytes[84]=100; $Bytes[85]=134
    [IO.File]::WriteAllBytes($Dll, $Bytes)
    $env:BIRDESK_TIMESTAMP_URL = 'https://example.invalid/timestamp'
    $Config = Get-BirdeskSigningConfig Production
    Assert-True ($Config.Errors.Count -eq 0 -and $Config.TimestampUrl -ceq $env:BIRDESK_TIMESTAMP_URL) 'timestamp override'
    Write-Output 'PASS Dlib publisher, architecture, runtimeconfig and timestamp override'
    foreach ($Key in 'DLIB','PROFILE','ACCOUNT','ENDPOINT') {
        Set-Fixture
        [Environment]::SetEnvironmentVariable("BIRDESK_AZURE_SIGNING_$Key", $null, 'Process')
        Assert-Rejected { Initialize-BirdeskSigner Production } "missing $Key"
    }
    foreach ($Pair in @(
        @('BIRDESK_SIGNING_THUMBPRINT','invalid'), @('BIRDESK_SIGNING_PFX_BASE64','incomplete'),
        @('BIRDESK_AZURE_SIGNING_ENDPOINT','https://test.codesigning.azure.net.example.invalid'),
        @('BIRDESK_AZURE_SIGNING_ENDPOINT','https://test.codesigning.azure.net/?x=y'),
        @('BIRDESK_TIMESTAMP_URL','https://example.invalid/?x=y'),
        @('BIRDESK_AZURE_SIGNING_CREDENTIAL','InteractiveBrowserCredential'),
        @('BIRDESK_AZURE_SIGNING_CREDENTIAL','WorkloadIdentityCredential'),
        @('BIRDESK_AZURE_SIGNING_CREDENTIAL','EnvironmentCredential')
    )) {
        Set-Fixture
        [Environment]::SetEnvironmentVariable($Pair[0], $Pair[1], 'Process')
        Assert-Rejected { Initialize-BirdeskSigner Production } 'invalid or conflicting signer options'
    }
    Write-Output 'PASS mode selection, incomplete and conflicting credentials'

    foreach ($Provider in 'AzureCliCredential','EnvironmentCredential','WorkloadIdentityCredential') {
        Set-Fixture
        if ($Provider -ne 'AzureCliCredential') { $env:BIRDESK_AZURE_SIGNING_CREDENTIAL = $Provider }
        $env:AZURE_TENANT_ID = [Guid]::NewGuid().ToString()
        $env:AZURE_CLIENT_ID = [Guid]::NewGuid().ToString()
        $env:AZURE_CLIENT_SECRET = [Guid]::NewGuid().ToString('N')
        $env:AZURE_FEDERATED_TOKEN_FILE = $TestFile
        $env:AZURE_CONFIG_DIR = $Temp
        $Signer = Initialize-BirdeskSigner Production
        Assert-True ($Signer.Method -eq 'AzureArtifactSigning' -and $Signer.Credential -ceq $Provider) 'provider selection'
        $Metadata = $Signer.MetadataPath
        Assert-True ([IO.Path]::GetFileName($Metadata) -ceq 'metadata.json') 'metadata filename'
        Assert-True ((Split-Path (Split-Path $Metadata -Parent) -Parent) -eq (Join-Path $Repository 'runtime/tmp')) 'metadata root'
        $Raw = [IO.File]::ReadAllText($Metadata)
        $Json = $Raw | ConvertFrom-Json
        Assert-True ($Json.Endpoint -ceq $env:BIRDESK_AZURE_SIGNING_ENDPOINT -and
            $Json.CertificateProfileName -ceq $env:BIRDESK_AZURE_SIGNING_PROFILE -and
            $Json.CodeSigningAccountName -ceq $env:BIRDESK_AZURE_SIGNING_ACCOUNT) 'metadata resources'
        Assert-True (@($Json.PSObject.Properties).Count -eq 4 -and $Json.ExcludeCredentials.Count -eq 9 -and
            $Json.ExcludeCredentials -cnotcontains $Provider) 'exact metadata schema and excluded providers'
        Assert-True (-not $Raw.Contains($env:AZURE_CLIENT_SECRET) -and -not $Raw.Contains($TestFile)) 'private inputs absent'
        Reset-Fixture
        $Probe = @('-NoProfile','-NonInteractive','-File',$PSCommandPath,'-CredentialProbe')
        $env:BIRDESK_SIGNING_PFX_PASSWORD = [Guid]::NewGuid().ToString()
        $env:AZURE_FEDERATED_TOKEN_FILE = $TestFile
        $env:AZURE_TOKEN_CREDENTIALS = 'Synthetic'
        $ProbeOutput = & $Runner $HostShell ($Probe + $Provider) $Signer
        Assert-True ($null -eq $ProbeOutput) 'child output discarded'
        if ($Provider -eq 'EnvironmentCredential') {
            & $Runner $HostShell ($Probe + 'Verify')
            Assert-Rejected { & $Runner $HostShell ($Probe + 'Reject') } 'nonzero child exit code'
            Assert-True (-not $env:AZURE_CLIENT_SECRET -and $env:AZURE_FEDERATED_TOKEN_FILE -eq $TestFile) 'parent process isolation'
        }
        $script:Calls.Clear()
        Invoke-BirdeskSignFile $TestFile $Signer
        Assert-True ($script:Calls.Count -eq 2) 'sign and verify every file'
        Assert-True (($script:Calls[0] -join '|') -ceq "sign|/v|/fd|SHA256|/tr|http://timestamp.acs.microsoft.com|/td|SHA256|/dlib|$Dll|/dmdf|$Metadata|$TestFile") 'exact signing arguments'
        Assert-True (($script:Calls[1] -join '|') -ceq "verify|/pa|/v|/tw|$TestFile") 'exact verification arguments'
        Close-BirdeskSigner $Signer
        Close-BirdeskSigner $Signer
        Assert-True (-not [IO.Directory]::Exists((Split-Path $Metadata -Parent))) 'cleanup and repeated close'
        Assert-True ($Signer.Environment.Count -eq 0) 'credential cleanup'
        Write-Output "PASS $Provider metadata, process isolation, signing and verification"
    }
    foreach ($InvalidSubject in 'CN=BISP&D S.R.L. extra, C=IT','CN=Different, O=BISP&D S.R.L., C=IT','O=BISP&D S.R.L., C=IT') {
        $script:Subject = $InvalidSubject
        Assert-Rejected { Assert-BirdeskAzureSignature -Path $TestFile -SignTool $TestTool } 'reject lookalike publisher'
    }
    $script:Subject = 'CN=BISP&D S.R.L., O=Sample, C=IT'
    $script:Status = 'HashMismatch'
    Assert-Rejected { Assert-BirdeskAzureSignature -Path $TestFile -SignTool $TestTool } 'reject invalid signature'
    $script:Status = 'Valid'
    foreach ($Mode in 'sign','verify','timestamp','metadata','dlib') {
        Set-Fixture
        $Signer = Initialize-BirdeskSigner Production
        $Metadata = $Signer.MetadataPath
        $script:Failure = $Mode
        $script:Timestamp = if ($Mode -eq 'timestamp') { $null } else { [object]::new() }
        if ($Mode -eq 'metadata') { [IO.File]::AppendAllText($Metadata, ' ') }
        if ($Mode -eq 'dlib') { [IO.File]::AppendAllText($Dll, ' ') }
        Assert-Rejected { Invoke-BirdeskSignFile $TestFile $Signer } "fail closed on $Mode"
        Assert-True (-not [IO.Directory]::Exists((Split-Path $Metadata -Parent))) "cleanup on $Mode"
    }
    Write-Output 'PASS publisher, timestamp, integrity, failed sign and verify, cleanup'
} finally {
    Close-BirdeskSigner $Signer
    foreach ($Key in $Original.Keys) { Set-BirdeskProcessVariable $Key $Original[$Key] }
    foreach ($File in $TestCli,$TestFile,$Dll,$RuntimeConfig) { [IO.File]::Delete($File) }
    if ([IO.Directory]::Exists($Temp)) { [IO.Directory]::Delete($Temp, $false) }
}
