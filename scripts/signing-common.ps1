# SPDX-License-Identifier: MIT
# Shared Authenticode signing helpers supporting ephemeral PFX secrets and
# hardware/cloud tokens in the Windows certificate store (e.g. Certum SimplySign).

function Get-BirdeskSigningEnvNames {
    return @(
        'BIRDESK_SIGNING_PFX_BASE64',
        'BIRDESK_SIGNING_PFX_PASSWORD',
        'BIRDESK_SIGNING_THUMBPRINT',
        'BIRDESK_TIMESTAMP_URL'
    )
}

function Resolve-BirdeskSignToolPath {
    $Cmd = Get-Command 'signtool.exe' -ErrorAction SilentlyContinue
    if ($Cmd) { return $Cmd.Source }
    $KitsRoot = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin'
    if (Test-Path -LiteralPath $KitsRoot) {
        $Candidates = Get-ChildItem -LiteralPath $KitsRoot -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending |
            ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } |
            Where-Object { Test-Path -LiteralPath $_ }
        foreach ($Candidate in $Candidates) { return $Candidate }
    }
    return $null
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
            PfxBase64    = $PfxBase64
            PfxPassword  = $PfxPassword
            TimestampUrl = $TimestampUrl
            SignTool     = $null
            Errors       = @()
        }
    }

    $Errors.Add('Production requires Authenticode signing credentials: set BIRDESK_SIGNING_THUMBPRINT (Certum Open Source / SimplySign) or both BIRDESK_SIGNING_PFX_BASE64 and BIRDESK_SIGNING_PFX_PASSWORD.')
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

function Initialize-BirdeskSigner([string]$BuildMode) {
    if ($BuildMode -ne 'Production') { return $null }
    $Config = Get-BirdeskSigningConfig $BuildMode
    if ($Config.Errors.Count -gt 0) {
        throw ($Config.Errors -join "`n")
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
            [Convert]::FromBase64String($Config.PfxBase64),
            $Config.PfxPassword,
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

function Invoke-BirdeskSignFile([string]$Path, $Signer) {
    if ($null -eq $Signer) { return }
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
    if ($null -ne $Signer -and $null -ne $Signer.Certificate) {
        $Signer.Certificate.Dispose()
        $Signer.Certificate = $null
    }
}
