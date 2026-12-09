# SPDX-License-Identifier: MIT
# Runs without elevation. Contains no password, key or database access.
$ErrorActionPreference = 'Stop'
$Record = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'launch.json') -Raw | ConvertFrom-Json
$Uri = $null
if (-not [Uri]::TryCreate($Record.url, [UriKind]::Absolute, [ref]$Uri) -or $Uri.Scheme -notin @('http','https') -or
    ($Uri.Scheme -eq 'http' -and $Uri.Host -ne '127.0.0.1') -or $Uri.UserInfo -or $Uri.Fragment) {
    throw 'No valid application URL is configured for this installation.'
}
Start-Process -FilePath $Uri.AbsoluteUri
