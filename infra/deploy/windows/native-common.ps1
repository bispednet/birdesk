# SPDX-License-Identifier: MIT
# Pure validation routines also run under PowerShell on Linux in regression tests.
Set-StrictMode -Version Latest

function Get-BirdeskSha256([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function ConvertTo-BirdeskProcessArgument([string]$Value) {
    if ($Value.IndexOf([char]0) -ge 0 -or $Value -match '[\r\n]') { throw 'Invalid process argument.' }
    $Escaped = [regex]::Replace($Value, '(\\*)"', '$1$1\"')
    $Escaped = [regex]::Replace($Escaped, '(\\+)$', '$1$1')
    return '"' + $Escaped + '"'
}

function Read-BirdeskZipMember($Entry, [long]$Maximum) {
    $Stream = $Entry.Open()
    $Memory = [IO.MemoryStream]::new()
    try {
        $Buffer = New-Object byte[] 4096
        while (($Read = $Stream.Read($Buffer, 0, $Buffer.Length)) -gt 0) {
            if ($Memory.Length + $Read -gt $Maximum) { throw 'ZIP metadata exceeds its size limit.' }
            $Memory.Write($Buffer, 0, $Read)
        }
        if ($Memory.Length -ne $Entry.Length) { throw 'ZIP metadata size mismatch.' }
        return ,$Memory.ToArray()
    } finally { $Memory.Dispose(); $Stream.Dispose() }
}

function Assert-BirdeskPublicOrigin([string]$Value) {
    $Uri = $null
    if (-not [Uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$Uri) -or
        $Uri.Scheme -ne 'https' -or -not $Uri.Host -or $Uri.UserInfo -or
        $Uri.AbsolutePath -ne '/' -or $Uri.Query -or $Uri.Fragment -or
        $Value -match '[\s"<>%]') {
        throw 'Use an HTTPS origin without path, credentials, query or fragment (https://assistenza.example.it).'
    }
    return $Uri.GetLeftPart([UriPartial]::Authority)
}

function Assert-BirdeskRelayHost([string]$Value) {
    if (-not $Value -or $Value.Length -gt 253 -or $Value -match '[\s/:\\"<>%]' -or
        [Uri]::CheckHostName($Value) -notin @([UriHostNameType]::Dns, [UriHostNameType]::IPv4)) {
        throw 'Relay host must be a DNS name or IPv4 address, without protocol, path or port.'
    }
    return $Value
}

function Assert-BirdeskNoReparsePath([string]$Path) {
    $Full = [IO.Path]::GetFullPath($Path)
    $Current = $Full
    while ($Current) {
        if (Test-Path -LiteralPath $Current) {
            $Item = Get-Item -LiteralPath $Current -Force
            if (($Item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw "Symbolic links/junctions are refused for installation paths: $Current"
            }
        }
        $Parent = [IO.Path]::GetDirectoryName($Current)
        if ($Parent -eq $Current) { break }
        $Current = $Parent
    }
    return $Full
}

function Read-BirdeskEnvironment([string]$Path) {
    $Values = @{}
    foreach ($Line in [IO.File]::ReadAllLines($Path)) {
        if (-not $Line.Trim() -or $Line.TrimStart().StartsWith('#')) { continue }
        $Parts = $Line.Split([char[]]@('='), 2)
        if ($Parts.Count -ne 2 -or $Parts[0] -cnotmatch '^[A-Z][A-Z0-9_]*$' -or $Values.ContainsKey($Parts[0])) {
            throw 'Invalid or duplicate configuration field. Configuration was not evaluated as code.'
        }
        $Values[$Parts[0]] = $Parts[1].Trim().Trim('"')
    }
    return $Values
}

function Assert-BirdeskStandaloneStart([string]$Action, [string]$Profile, [string]$StoreMode, [string]$PublicUrl, [string]$DataDir) {
    if ($Action -ne 'Start' -or $Profile -ne 'store' -or $StoreMode -ne 'standalone' -or
        $PublicUrl -ne 'http://127.0.0.1:8095') {
        throw 'Automatic startup requires the standalone SmartAssist installation.'
    }
    # A preserved profile may differ from the mode recorded by an old installer.
    $Values = Read-BirdeskEnvironment (Join-Path $DataDir 'store.env')
    if ($Values['BIRDESK_STORE_MODE'] -ne 'standalone' -or
        $Values['BIRDESK_PUBLIC_URL'] -ne $PublicUrl -or $Values['BIRDESK_HTTP_BIND'] -ne '127.0.0.1:8095') {
        throw 'Automatic startup refused because the saved profile is not local standalone.'
    }
}

function Expand-BirdeskImportZip([string]$ZipPath, [string]$Destination) {
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    if (Test-Path -LiteralPath $Destination) { throw 'Import destination must be new.' }
    $null = Assert-BirdeskNoReparsePath $Destination
    $ArchiveFile = [IO.File]::Open($ZipPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    $Archive = $null
    $Created = $false
    try {
        $Archive = [IO.Compression.ZipArchive]::new($ArchiveFile, [IO.Compression.ZipArchiveMode]::Read, $false)
        $Names = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
        $Expected = @('manifest.json', 'smartassist.db', 'LEGGIMI.txt')
        if ($Archive.Entries.Count -ne 3) { throw 'The ZIP must contain exactly manifest.json, smartassist.db, LEGGIMI.txt.' }
        foreach ($Entry in $Archive.Entries) {
            if ($Expected -cnotcontains $Entry.FullName -or -not $Names.Add($Entry.FullName)) {
                throw 'Unexpected, duplicated or unsafe ZIP member.'
            }
            $FileType = ($Entry.ExternalAttributes -shr 16) -band 0xF000
            $Limit = if ($Entry.FullName -ceq 'smartassist.db') { 10GB } else { 64KB }
            if ($FileType -notin @(0, 0x8000) -or $Entry.Length -lt 0 -or $Entry.Length -gt $Limit) {
                throw 'Import ZIP contains a non-regular or oversized member.'
            }
        }
        $ManifestEntry = $Archive.GetEntry('manifest.json')
        $Text = [Text.UTF8Encoding]::new($false, $true).GetString((Read-BirdeskZipMember $ManifestEntry 64KB))
        $null = Read-BirdeskZipMember $Archive.GetEntry('LEGGIMI.txt') 64KB
        # Restrict manifest vocabulary and reject duplicate property names before
        # ConvertFrom-Json (Windows PowerShell 5.1 otherwise accepts duplicates).
        $PropertyNames = [regex]::Matches($Text, '"((?:[^"\\]|\\.)*)"\s*:')
        $Seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
        foreach ($Property in $PropertyNames) {
            $Name = $Property.Groups[1].Value
            if ($Name -match '\\' -or -not $Seen.Add($Name)) { throw 'Duplicate or escaped JSON property in import manifest.' }
        }
        $Manifest = $Text | ConvertFrom-Json -ErrorAction Stop
        $DatabaseEntry = $Archive.GetEntry('smartassist.db')
        if (($Manifest.schema -isnot [int] -and $Manifest.schema -isnot [long]) -or
            $Manifest.schema -ne 1 -or $Manifest.type -cne 'birdesk-smartassist-import' -or
            $Manifest.database.path -cne 'smartassist.db' -or
            $Manifest.database.sha256 -cnotmatch '^[a-f0-9]{64}$' -or
            ($Manifest.database.size_bytes -isnot [int] -and $Manifest.database.size_bytes -isnot [long]) -or
            $Manifest.database.size_bytes -ne $DatabaseEntry.Length -or
            $Manifest.database.size_bytes -lt 16 -or
            [Math]::Truncate([double]$Manifest.database.size_bytes) -ne $Manifest.database.size_bytes) {
            throw 'Invalid import manifest, database size or SHA-256.'
        }
        $TableNames = @($Manifest.tables.PSObject.Properties.Name)
        if ($TableNames.Count -ne 3) { throw 'Invalid import table counts.' }
        foreach ($Table in @('customers', 'repairs', 'shop_config')) {
            if ($TableNames -cnotcontains $Table) { throw 'Missing import table count.' }
            $Count = $Manifest.tables.$Table
            if (($Count -isnot [int] -and $Count -isnot [long]) -or $Count -lt 0 -or
                [Math]::Truncate([double]$Count) -ne $Count) { throw 'Invalid import table count.' }
        }
        $null = [IO.Directory]::CreateDirectory($Destination)
        $Created = $true
        $Database = Join-Path $Destination 'smartassist.db'
        $InputStream = $DatabaseEntry.Open()
        try {
            $OutputStream = [IO.File]::Open($Database, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
            try {
                $Buffer = New-Object byte[] (1MB)
                [long]$Total = 0
                while (($Read = $InputStream.Read($Buffer, 0, $Buffer.Length)) -gt 0) {
                    $Total += $Read
                    if ($Total -gt $DatabaseEntry.Length) { throw 'ZIP expands beyond its declared database size.' }
                    $OutputStream.Write($Buffer, 0, $Read)
                }
                $OutputStream.Flush($true)
            } finally { $OutputStream.Dispose() }
        } finally { $InputStream.Dispose() }
        if ((Get-Item -LiteralPath $Database).Length -ne $Manifest.database.size_bytes -or
            (Get-BirdeskSha256 $Database) -cne $Manifest.database.sha256) { throw 'Imported database SHA-256 does not match the manifest.' }
        $HeaderStream = [IO.File]::OpenRead($Database)
        try {
            $Header = New-Object byte[] 16
            $null = $HeaderStream.Read($Header, 0, 16)
            if ([Text.Encoding]::ASCII.GetString($Header) -cne "SQLite format 3`0") { throw 'Import is not a SQLite database.' }
        } finally { $HeaderStream.Dispose() }
        return @{ Database = $Database; Manifest = $Manifest }
    } catch {
        if ($Created -and (Test-Path -LiteralPath $Destination)) { Remove-Item -LiteralPath $Destination -Recurse -Force }
        throw
    } finally {
        if ($null -ne $Archive) { $Archive.Dispose() }
        $ArchiveFile.Dispose()
    }
}

function New-BirdeskServiceXml([string]$ServiceName, [string]$Profile, [string]$AppDir, [string]$DataDir) {
    if ($Profile -notin @('store', 'monolith', 'relay') -or $ServiceName -notin @('BirdeskStore', 'BirdeskServer')) {
        throw 'Invalid service profile.'
    }
    foreach ($Path in @($AppDir, $DataDir)) {
        if ($Path -match '[%"\r\n]') { throw 'Service paths may not contain quotes, percent expansion or newlines.' }
    }
    $Document = [Xml.XmlDocument]::new()
    $Service = $Document.CreateElement('service')
    $null = $Document.AppendChild($Service)
    $Values = [ordered]@{
        id = $ServiceName
        name = $(if ($Profile -eq 'store') { 'SmartAssist Store' } else { 'Birdesk Server' })
        description = 'Birdesk native application service. Persistent data is preserved on uninstall.'
        executable = (Join-Path $AppDir $(if ($Profile -eq 'store') { 'smartassist-store.exe' } else { 'birdesk-server.exe' }))
        arguments = $(if ($Profile -eq 'store') { 'run "' + $DataDir.TrimEnd('\') + '"' } elseif ($Profile -eq 'relay') { 'relay' } else { '' })
        workingdirectory = $DataDir
        startmode = 'Automatic'
        delayedAutoStart = 'true'
        stoptimeout = '45sec'
        stopparentprocessfirst = 'true'
        logpath = (Join-Path $DataDir 'logs')
    }
    foreach ($Key in $Values.Keys) {
        $Element = $Document.CreateElement($Key)
        $Element.InnerText = $Values[$Key]
        $null = $Service.AppendChild($Element)
    }
    if ($Profile -ne 'store') {
        $Environment = $Document.CreateElement('env')
        $Environment.SetAttribute('name', 'BIRDESK_ENV_FILE')
        $Environment.SetAttribute('value', (Join-Path $DataDir $(if ($Profile -eq 'relay') { 'vps.env' } else { 'birdesk.env' })))
        $null = $Service.AppendChild($Environment)
    }
    $Account = $Document.CreateElement('serviceaccount')
    foreach ($Pair in @(@('domain', 'NT AUTHORITY'), @('user', 'LocalService'))) {
        $Element = $Document.CreateElement($Pair[0]); $Element.InnerText = $Pair[1]; $null = $Account.AppendChild($Element)
    }
    $null = $Service.AppendChild($Account)
    $Log = $Document.CreateElement('log'); $Log.SetAttribute('mode', 'roll-by-size')
    foreach ($Pair in @(@('sizeThreshold', '10240'), @('keepFiles', '8'))) {
        $Element = $Document.CreateElement($Pair[0]); $Element.InnerText = $Pair[1]; $null = $Log.AppendChild($Element)
    }
    $null = $Service.AppendChild($Log)
    $Failure = $Document.CreateElement('onfailure'); $Failure.SetAttribute('action', 'restart'); $Failure.SetAttribute('delay', '30sec')
    $null = $Service.AppendChild($Failure)
    return $Document
}
