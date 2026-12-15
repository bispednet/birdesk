# SPDX-License-Identifier: MIT
# Windows fixed versions contain four unsigned 16-bit integers. Keep the
# full suite version (including any local label) in both display strings.
function Get-BirdeskWindowsVersion([string]$Version) {
    if ($Version -cnotmatch '\A([0-9]+)\.([0-9]+)\.([0-9]+)(?:-rc\.([0-9]+))?(?:\+[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?\z') {
        throw 'Expected a suite version such as 2.0.0 or 2.0.0-rc.21.'
    }
    $Numbers = foreach ($Index in 1..4) { [uint16]$Matches[$Index] }
    return ($Numbers -join '.')
}

function Assert-BirdeskWindowsVersion([string]$Path, [string]$Version) {
    $Expected = Get-BirdeskWindowsVersion $Version
    $Info = [Diagnostics.FileVersionInfo]::GetVersionInfo((Get-Item -LiteralPath $Path -ErrorAction Stop).FullName)
    $File = $Info.FileMajorPart,$Info.FileMinorPart,$Info.FileBuildPart,$Info.FilePrivatePart -join '.'
    $Product = $Info.ProductMajorPart,$Info.ProductMinorPart,$Info.ProductBuildPart,$Info.ProductPrivatePart -join '.'
    # Inno Setup pads the display fields with trailing spaces.
    if (([string]$Info.FileVersion).TrimEnd(' ') -cne $Version -or ([string]$Info.ProductVersion).TrimEnd(' ') -cne $Version -or
        $File -cne $Expected -or $Product -cne $Expected) {
        throw "Windows version mismatch for $([IO.Path]::GetFileName($Path)). Expected $Version ($Expected)."
    }
}
