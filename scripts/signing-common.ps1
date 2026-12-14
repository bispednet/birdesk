# SPDX-License-Identifier: MIT
# Shared Authenticode signing helpers for Azure Artifact Signing, ephemeral
# PFX secrets and hardware/cloud tokens in the Windows certificate store.

function Set-BirdeskProcessVariable([string]$Name, $Value) {
    # PowerShell can coerce $null to an empty string on .NET 9+. Cargo and
    # identity providers distinguish an empty variable from an absent one.
    if ($null -eq $Value) { $Value = [NullString]::Value }
    [Environment]::SetEnvironmentVariable($Name, $Value, 'Process')
}

function Get-BirdeskSigningEnvNames {
    return @(
        'BIRDESK_SIGNING_PFX_BASE64',
        'BIRDESK_SIGNING_PFX_PASSWORD',
        'BIRDESK_SIGNING_THUMBPRINT',
        'BIRDESK_TIMESTAMP_URL',
        'BIRDESK_AZURE_SIGNING_ENDPOINT',
        'BIRDESK_AZURE_SIGNING_ACCOUNT',
        'BIRDESK_AZURE_SIGNING_PROFILE',
        'BIRDESK_AZURE_SIGNING_DLIB',
        'BIRDESK_AZURE_SIGNING_CREDENTIAL',
        'AZURE_CONFIG_DIR',
        'AZURE_TOKEN_CREDENTIALS',
        'AZURE_TENANT_ID',
        'AZURE_CLIENT_ID',
        'AZURE_CLIENT_SECRET',
        'AZURE_CLIENT_CERTIFICATE_PATH',
        'AZURE_CLIENT_CERTIFICATE_PASSWORD',
        'AZURE_CLIENT_SEND_CERTIFICATE_CHAIN',
        'AZURE_FEDERATED_TOKEN_FILE'
    )
}

function Resolve-BirdeskSignToolPath([switch]$Azure) {
    if (-not $Azure) {
        $Cmd = Get-Command 'signtool.exe' -ErrorAction SilentlyContinue
        if ($Cmd) { return $Cmd.Source }
    }
    $KitsRoot = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    if (Test-Path -LiteralPath $KitsRoot) {
        $Candidates = Get-ChildItem -LiteralPath $KitsRoot -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '^10\.0\.\d+\.\d+$' -and
                (-not $Azure -or [version]$_.Name -ge [version]'10.0.22621.0') } |
            Sort-Object { [version]$_.Name } -Descending |
            ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } |
            Where-Object { Test-Path -LiteralPath $_ }
        foreach ($Candidate in $Candidates) { return $Candidate }
    }
    return $null
}

function Test-BirdeskCertificateCN($Certificate, [string]$Expected) {
    # Check the actual common name, not a substring of the rendered subject.
    # A company name in O, OU or a longer CN must never match.
    if ($null -eq $Certificate) { return $false }
    $DN = $Certificate.SubjectName.Decode(
        [Security.Cryptography.X509Certificates.X500DistinguishedNameFlags]::UseNewLines)
    $CN = @($DN -split '\r?\n' | Where-Object { $_ -match '^CN=' })
    return $CN.Count -eq 1 -and $CN[0] -ceq "CN=$Expected"
}

function Test-BirdeskAzureDlib([string]$Path) {
    if ($Path -notmatch '^[A-Za-z]:[\\/]' -or $Path -notmatch '[\\/]Azure\.CodeSigning\.Dlib\.dll\z') {
        return $false
    }
    try {
        $File = Get-Item -LiteralPath $Path -ErrorAction Stop
        if ($File.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $false }
        $Reader = [IO.BinaryReader]::new([IO.File]::OpenRead($File.FullName))
        try {
            if ($Reader.ReadUInt16() -ne 0x5a4d) { return $false }
            $Reader.BaseStream.Position = 0x3c
            $Reader.BaseStream.Position = $Reader.ReadUInt32()
            if ($Reader.ReadUInt32() -ne 0x4550 -or $Reader.ReadUInt16() -ne 0x8664) { return $false }
        } finally { $Reader.Dispose() }
        $Runtime = Get-Item -LiteralPath (Join-Path $File.DirectoryName 'Azure.CodeSigning.Dlib.runtimeconfig.json') -ErrorAction Stop
        if ($Runtime.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $false }
        $Framework = (Get-Content -LiteralPath $Runtime.FullName -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop).runtimeOptions.framework
        if ($Framework.name -cne 'Microsoft.NETCore.App' -or $Framework.version -notmatch '^\d+\.\d+\.\d+$') { return $false }
        $Signature = Get-AuthenticodeSignature -LiteralPath $File.FullName -ErrorAction Stop
        return $Signature.Status -eq 'Valid' -and (Test-BirdeskCertificateCN $Signature.SignerCertificate 'Microsoft Corporation')
    } catch { return $false }
}

function Get-BirdeskAzureSigningConfig {
    $Errors = [Collections.Generic.List[string]]::new()
    $Endpoint = $env:BIRDESK_AZURE_SIGNING_ENDPOINT
    $Account = $env:BIRDESK_AZURE_SIGNING_ACCOUNT
    $Profile = $env:BIRDESK_AZURE_SIGNING_PROFILE
    $Dlib = $env:BIRDESK_AZURE_SIGNING_DLIB
    $Credential = $env:BIRDESK_AZURE_SIGNING_CREDENTIAL
    if (-not $Credential) { $Credential = 'AzureCliCredential' }
    $Timestamp = $env:BIRDESK_TIMESTAMP_URL
    if (-not $Timestamp) { $Timestamp = 'http://timestamp.acs.microsoft.com' }
    if ($env:BIRDESK_SIGNING_PFX_BASE64 -or $env:BIRDESK_SIGNING_PFX_PASSWORD -or $env:BIRDESK_SIGNING_THUMBPRINT) {
        $Errors.Add('Azure Artifact Signing cannot be combined with a PFX or certificate thumbprint.')
    }
    if ($Endpoint -notmatch '\Ahttps://[a-z][a-z0-9-]*\.codesigning\.azure\.net/?\z') {
        $Errors.Add('Set BIRDESK_AZURE_SIGNING_ENDPOINT to the regional HTTPS endpoint on codesigning.azure.net.')
    }
    if ($Account -notmatch '\A(?!.*--)[a-z][a-z0-9-]{1,22}[a-z0-9]\z') {
        $Errors.Add('Set BIRDESK_AZURE_SIGNING_ACCOUNT to the Artifact Signing account name.')
    }
    if ($Profile -notmatch '\A[a-z0-9][a-z0-9_-]*\z') {
        $Errors.Add('Set BIRDESK_AZURE_SIGNING_PROFILE to the certificate profile name.')
    }
    if (-not (Test-BirdeskAzureDlib $Dlib)) {
        $Errors.Add('BIRDESK_AZURE_SIGNING_DLIB must point to a local, Microsoft-signed x64 Azure.CodeSigning.Dlib.dll with its runtimeconfig.json.')
    }
    $Tool = Resolve-BirdeskSignToolPath -Azure
    if (-not $Tool) { $Errors.Add('Install Windows SDK 10.0.22621 or later with x64 SignTool.') }
    if ($Timestamp -notmatch '\Ahttps?://[a-z0-9.-]+(:\d+)?(/[a-z0-9._~/-]*)?\z' -or
        -not [Uri]::IsWellFormedUriString($Timestamp, [UriKind]::Absolute) -or
        ([uri]$Timestamp).HostNameType -ne [UriHostNameType]::Dns) {
        $Errors.Add('BIRDESK_TIMESTAMP_URL must be an HTTP(S) timestamp server URL without credentials or query values.')
    }
    $Names = @()
    if ($Credential -ceq 'AzureCliCredential') {
        $Names = @('AZURE_CONFIG_DIR')
        if (-not (Get-Command 'az' -CommandType Application -ErrorAction SilentlyContinue)) {
            $Errors.Add('AzureCliCredential requires Azure CLI on PATH.')
        }
    } elseif ($Credential -cin @('EnvironmentCredential','WorkloadIdentityCredential')) {
        $Names = @('AZURE_TENANT_ID','AZURE_CLIENT_ID')
        if (-not $env:AZURE_CLIENT_ID -or -not $env:AZURE_TENANT_ID) {
            $Errors.Add('Set AZURE_CLIENT_ID and AZURE_TENANT_ID for CI authentication.')
        }
        if ($Credential -ceq 'WorkloadIdentityCredential') {
            $Names += 'AZURE_FEDERATED_TOKEN_FILE'
            if (-not [IO.File]::Exists($env:AZURE_FEDERATED_TOKEN_FILE)) {
                $Errors.Add('WorkloadIdentityCredential requires AZURE_FEDERATED_TOKEN_FILE.')
            }
        } elseif ($env:AZURE_CLIENT_SECRET -and -not $env:AZURE_CLIENT_CERTIFICATE_PATH) {
            $Names += 'AZURE_CLIENT_SECRET'
        } elseif (-not $env:AZURE_CLIENT_SECRET -and [IO.File]::Exists($env:AZURE_CLIENT_CERTIFICATE_PATH)) {
            $Names += @('AZURE_CLIENT_CERTIFICATE_PATH','AZURE_CLIENT_CERTIFICATE_PASSWORD','AZURE_CLIENT_SEND_CERTIFICATE_CHAIN')
        } else {
            $Errors.Add('EnvironmentCredential requires exactly one of AZURE_CLIENT_SECRET or AZURE_CLIENT_CERTIFICATE_PATH.')
        }
    } else {
        $Errors.Add('BIRDESK_AZURE_SIGNING_CREDENTIAL must be AzureCliCredential, EnvironmentCredential or WorkloadIdentityCredential.')
    }
    # These are the provider names understood by the Microsoft signing Dlib.
    $Providers = @(
        'EnvironmentCredential','ManagedIdentityCredential','WorkloadIdentityCredential',
        'SharedTokenCacheCredential','VisualStudioCredential','VisualStudioCodeCredential',
        'AzureCliCredential','AzurePowerShellCredential','AzureDeveloperCliCredential','InteractiveBrowserCredential'
    )
    return @{
        Method = 'AzureArtifactSigning'; Errors = @($Errors)
        SignTool = $Tool; Dlib = $Dlib; TimestampUrl = $Timestamp
        Credential = $Credential; CredentialNames = $Names
        Metadata = [ordered]@{
            Endpoint = $Endpoint; CodeSigningAccountName = $Account; CertificateProfileName = $Profile
            ExcludeCredentials = @($Providers | Where-Object { $_ -cne $Credential })
        }
    }
}

function Get-BirdeskSigningConfig([string]$BuildMode) {
    $PfxBase64 = [Environment]::GetEnvironmentVariable('BIRDESK_SIGNING_PFX_BASE64')
    $PfxPassword = [Environment]::GetEnvironmentVariable('BIRDESK_SIGNING_PFX_PASSWORD')
    $RawThumbprint = [Environment]::GetEnvironmentVariable('BIRDESK_SIGNING_THUMBPRINT')
    $TimestampOverride = [Environment]::GetEnvironmentVariable('BIRDESK_TIMESTAMP_URL')
    $Errors = [Collections.Generic.List[string]]::new()

    if ($BuildMode -ne 'Production') {
        return @{
            Method       = 'None'
            Thumbprint   = $null
            PfxBase64    = $null
            PfxPassword  = $null
            TimestampUrl = $null
            SignTool     = $null
            Errors       = @()
        }
    }

    # A partial Azure configuration is an error. Never fall back to another signer.
    if ($env:BIRDESK_AZURE_SIGNING_ENDPOINT -or $env:BIRDESK_AZURE_SIGNING_ACCOUNT -or
        $env:BIRDESK_AZURE_SIGNING_PROFILE -or $env:BIRDESK_AZURE_SIGNING_DLIB -or $env:BIRDESK_AZURE_SIGNING_CREDENTIAL) {
        return Get-BirdeskAzureSigningConfig
    }
    if ($RawThumbprint) {
        $Thumbprint = ($RawThumbprint -replace '[\s:-]', '').ToUpperInvariant()
        if ($Thumbprint -notmatch '^[0-9A-F]{40}$') {
            $Errors.Add('BIRDESK_SIGNING_THUMBPRINT must be a 40-character hexadecimal SHA-1 thumbprint.')
        }
        $SignTool = Resolve-BirdeskSignToolPath
        if (-not $SignTool) {
            $Errors.Add('Windows SDK signtool.exe (x64) is required when using BIRDESK_SIGNING_THUMBPRINT.')
        }
        if ($Thumbprint -match '^[0-9A-F]{40}$') {
            $StoreHit = (Test-Path -LiteralPath "Cert:\CurrentUser\My\$Thumbprint") -or
                        (Test-Path -LiteralPath "Cert:\LocalMachine\My\$Thumbprint")
            if (-not $StoreHit) {
                $Errors.Add("Certificate thumbprint $Thumbprint was not found in CurrentUser\My or LocalMachine\My. Sign in to SimplySign Desktop or install the certificate first.")
            }
        }
        $TimestampUrl = if ($TimestampOverride) { $TimestampOverride.Trim() } else { 'http://time.certum.pl' }
        return @{
            Method       = 'Thumbprint'
            Thumbprint   = $Thumbprint
            PfxBase64    = $null
            PfxPassword  = $null
            TimestampUrl = $TimestampUrl
            SignTool     = $SignTool
            Errors       = @($Errors)
        }
    }

    if ($PfxBase64 -and $PfxPassword) {
        $TimestampUrl = if ($TimestampOverride) { $TimestampOverride.Trim() } else { 'http://timestamp.digicert.com' }
        return @{
            Method       = 'Pfx'
            Thumbprint   = $null
            PfxBase64    = $null
            PfxPassword  = $null
            TimestampUrl = $TimestampUrl
            SignTool     = $null
            Errors       = @()
        }
    }

    $Errors.Add('Production requires Azure Artifact Signing, BIRDESK_SIGNING_THUMBPRINT, or both BIRDESK_SIGNING_PFX_BASE64 and BIRDESK_SIGNING_PFX_PASSWORD.')
    return @{
        Method       = 'Missing'
        Thumbprint   = $null
        PfxBase64    = $null
        PfxPassword  = $null
        TimestampUrl = $null
        SignTool     = $null
        Errors       = @($Errors)
    }
}

function New-BirdeskAzureSigner($Config) {
    $Signer = @{
        Method = $Config.Method; Certificate = $null; TimestampUrl = $Config.TimestampUrl
        SignTool = $Config.SignTool; Dlib = $Config.Dlib; Credential = $Config.Credential
        Environment = @{}; MetadataPath = $null; MetadataDirectory = $null
    }
    try {
        # Builders remove the original variables before launching compiler tools.
        # Only the sign process receives the selected provider's environment.
        foreach ($Name in $Config.CredentialNames) {
            $Value = [Environment]::GetEnvironmentVariable($Name, 'Process')
            if ($Value) {
                $Signer.Environment[$Name] = [Net.NetworkCredential]::new('', $Value).SecurePassword
            }
        }
        $Root = Split-Path -Parent $PSScriptRoot
        foreach ($Part in @('runtime','tmp')) {
            $Root = Join-Path $Root $Part
            $Dir = [IO.Directory]::CreateDirectory($Root)
            if ($Dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unsafe signing directory.' }
        }
        $Directory = Join-Path $Root ('azure-signing-' + [Guid]::NewGuid().ToString('N'))
        $null = New-Item -ItemType Directory -Path $Directory -ErrorAction Stop
        $Signer.MetadataDirectory = $Directory
        $Acl = [Security.AccessControl.DirectorySecurity]::new()
        $Acl.SetAccessRuleProtection($true, $false)
        $Owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
        $Acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
            $Owner, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
        Set-Acl -LiteralPath $Directory -AclObject $Acl -ErrorAction Stop
        $Path = Join-Path $Directory 'metadata.json'
        $Bytes = [Text.UTF8Encoding]::new($false).GetBytes(($Config.Metadata | ConvertTo-Json -Depth 3 -Compress))
        $Stream = [IO.File]::Open($Path, 'CreateNew', 'Write', 'None')
        $Signer.MetadataPath = $Path
        try { $Stream.Write($Bytes, 0, $Bytes.Length) } finally { $Stream.Dispose() }
        $Signer.MetadataHash = (Get-FileHash -LiteralPath $Path -Algorithm SHA256 -ErrorAction Stop).Hash
        $Signer.DlibHash = (Get-FileHash -LiteralPath $Config.Dlib -Algorithm SHA256 -ErrorAction Stop).Hash
        return $Signer
    } catch {
        Close-BirdeskSigner $Signer
        throw 'Azure Artifact Signing initialization failed. Check the client tools and runtime/tmp permissions.'
    }
}

function Initialize-BirdeskSigner([string]$BuildMode) {
    if ($BuildMode -ne 'Production') { return $null }
    $Config = Get-BirdeskSigningConfig $BuildMode
    if ($Config.Errors.Count -gt 0) {
        throw ($Config.Errors -join "`n")
    }
    if ($Config.Method -eq 'AzureArtifactSigning') {
        return New-BirdeskAzureSigner $Config
    }
    if ($Config.Method -eq 'Thumbprint') {
        return @{
            Method       = 'Thumbprint'
            Thumbprint   = $Config.Thumbprint
            TimestampUrl = $Config.TimestampUrl
            SignTool     = $Config.SignTool
            Certificate  = $null
        }
    }
    if ($Config.Method -eq 'Pfx') {
        $Cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new(
            [Convert]::FromBase64String($env:BIRDESK_SIGNING_PFX_BASE64),
            $env:BIRDESK_SIGNING_PFX_PASSWORD,
            [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
        )
        if (-not $Cert.HasPrivateKey) {
            $Cert.Dispose()
            throw 'The signing certificate has no private key.'
        }
        return @{
            Method       = 'Pfx'
            Thumbprint   = $null
            TimestampUrl = $Config.TimestampUrl
            SignTool     = $null
            Certificate  = $Cert
        }
    }
    throw 'Unsupported signing configuration.'
}

function Invoke-BirdeskAzureSignTool([string]$SignTool, [string[]]$Arguments, $Signer = $null) {
    $Start = [Diagnostics.ProcessStartInfo]::new()
    $Start.FileName = $SignTool
    $Start.UseShellExecute = $false
    $Start.CreateNoWindow = $true
    $Start.RedirectStandardOutput = $true
    $Start.RedirectStandardError = $true
    # Also works on Windows PowerShell 5.1, which has no ArgumentList API.
    # Only complete filenames, switch names and validated URLs are passed.
    $Start.Arguments = ($Arguments | ForEach-Object {
        if ($_ -match '["\x00-\x1f]|\\\z') { throw 'Invalid SignTool argument.' }
        '"' + $_ + '"'
    }) -join ' '
    foreach ($Key in @($Start.EnvironmentVariables.Keys)) {
        if ($Key -like 'AZURE_*' -or $Key -like 'BIRDESK_*') { $Start.EnvironmentVariables.Remove($Key) }
    }
    $Process = [Diagnostics.Process]::new()
    try {
        if ($null -ne $Signer) {
            # Dlib 1.0.151 uses Azure.Identity 1.14. Select one provider via
            # ExcludeCredentials. Single names in AZURE_TOKEN_CREDENTIALS need 1.15.
            if ($Signer.Credential -ceq 'AzureCliCredential') {
                $Start.EnvironmentVariables['AZURE_LOGGING_ENABLE_LOG_FILE'] = 'false'
                $Start.EnvironmentVariables['AZURE_CORE_COLLECT_TELEMETRY'] = 'no'
            }
            foreach ($Key in $Signer.Environment.Keys) {
                $Start.EnvironmentVariables[$Key] = [Net.NetworkCredential]::new('', $Signer.Environment[$Key]).Password
            }
        }
        $Process.StartInfo = $Start
        if (-not $Process.Start()) { throw 'SignTool did not start.' }
        # Do not log Dlib diagnostics, even on failure. Drain both streams
        # concurrently to prevent a verbose SignTool process from blocking.
        $Out = $Process.StandardOutput.BaseStream.CopyToAsync([IO.Stream]::Null)
        $Err = $Process.StandardError.BaseStream.CopyToAsync([IO.Stream]::Null)
        $Process.WaitForExit()
        [Threading.Tasks.Task]::WaitAll([Threading.Tasks.Task[]]@($Out,$Err))
        $Code = $Process.ExitCode
    } catch {
        throw 'Could not execute Azure Artifact Signing with SignTool.'
    } finally {
        $Start.EnvironmentVariables.Clear()
        $Process.Dispose()
    }
    if ($Code -ne 0) { throw "SignTool $($Arguments[0]) failed (exit $Code). Check the signing identity, permissions and timestamp service." }
}

function Assert-BirdeskAzureSignature([string]$Path, [string]$SignTool) {
    $File = Get-Item -LiteralPath $Path -ErrorAction Stop
    Invoke-BirdeskAzureSignTool $SignTool @('verify','/pa','/v','/tw',$File.FullName)
    $Signature = Get-AuthenticodeSignature -LiteralPath $File.FullName -ErrorAction Stop
    if ($Signature.Status -ne 'Valid' -or $null -eq $Signature.SignerCertificate -or $null -eq $Signature.TimeStamperCertificate) {
        throw 'Expected a valid, timestamped Authenticode signature.'
    }
    if (-not (Test-BirdeskCertificateCN $Signature.SignerCertificate 'BISP&D S.R.L.')) {
        throw 'Unexpected Authenticode publisher. The expected common name is BISP&D S.R.L.'
    }
}

function Invoke-BirdeskSignFile([string]$Path, $Signer) {
    if ($null -eq $Signer) { return }
    if ($Signer.Method -eq 'AzureArtifactSigning') {
        try {
            $File = Get-Item -LiteralPath $Path -ErrorAction Stop
            if ($File.PSIsContainer -or ($File.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw 'Expected a regular file for signing.'
            }
            if (-not $Signer.MetadataPath -or
                (Get-FileHash -LiteralPath $Signer.MetadataPath -Algorithm SHA256 -ErrorAction Stop).Hash -cne $Signer.MetadataHash -or
                (Get-FileHash -LiteralPath $Signer.Dlib -Algorithm SHA256 -ErrorAction Stop).Hash -cne $Signer.DlibHash) {
                throw 'Azure signing metadata or Dlib changed after initialization.'
            }
            Invoke-BirdeskAzureSignTool $Signer.SignTool @(
                'sign','/v','/fd','SHA256','/tr',$Signer.TimestampUrl,'/td','SHA256',
                '/dlib',$Signer.Dlib,'/dmdf',$Signer.MetadataPath,$File.FullName
            ) $Signer
            Assert-BirdeskAzureSignature -Path $File.FullName -SignTool $Signer.SignTool
        } catch {
            Close-BirdeskSigner $Signer
            throw
        }
        return
    }
    if ($Signer.Method -eq 'Thumbprint') {
        & $Signer.SignTool sign /sha1 $Signer.Thumbprint /tr $Signer.TimestampUrl /td sha256 /fd sha256 $Path
        if ($LASTEXITCODE -ne 0) {
            throw "signtool.exe Authenticode signing failed (exit $LASTEXITCODE) for $([IO.Path]::GetFileName($Path))"
        }
        return
    }
    if ($Signer.Method -eq 'Pfx') {
        $Result = Set-AuthenticodeSignature -FilePath $Path -Certificate $Signer.Certificate -HashAlgorithm SHA256 -TimestampServer $Signer.TimestampUrl
        if ($Result.Status -ne 'Valid') {
            throw "Authenticode signing failed for $([IO.Path]::GetFileName($Path)): $($Result.StatusMessage)"
        }
        return
    }
    throw 'Unknown Authenticode signer state.'
}

function Close-BirdeskSigner($Signer) {
    if ($null -ne $Signer -and $Signer.Method -eq 'AzureArtifactSigning') {
        foreach ($Secret in $Signer.Environment.Values) { $Secret.Dispose() }
        $Signer.Environment.Clear()
        if ($Signer.MetadataPath) {
            [IO.File]::Delete($Signer.MetadataPath)
            $Signer.MetadataPath = $null
        }
        if ($Signer.MetadataDirectory) {
            [IO.Directory]::Delete($Signer.MetadataDirectory, $false)
            $Signer.MetadataDirectory = $null
        }
    }
    if ($null -ne $Signer -and $null -ne $Signer.Certificate) {
        $Signer.Certificate.Dispose()
        $Signer.Certificate = $null
    }
}
