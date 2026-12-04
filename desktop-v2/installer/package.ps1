param(
    [ValidatePattern('^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$')]
    [string]$Version,
    [string]$OutputDirectory,
    [string]$PublicKey = $env:DESKTOP_RELEASE_PUBLIC_KEY,
    [string]$Vpk
)

$ErrorActionPreference = 'Stop'
$desktop = Split-Path $PSScriptRoot -Parent
$dist = Join-Path $desktop 'dist'
if (!$Version) {
    $last = Get-ChildItem -LiteralPath $dist -Filter 'Life-WPF-*-x64-setup.exe' -ErrorAction SilentlyContinue |
        ForEach-Object {
            if ($_.Name -match '^Life-WPF-(\d+\.\d+\.\d+)-x64-setup\.exe$') { [version]$Matches[1] }
        } | Sort-Object -Descending | Select-Object -First 1
    $Version = if ($last) { "$($last.Major).$($last.Minor).$($last.Build + 1)" } else { '0.1.7' }
}
if (!$OutputDirectory) { $OutputDirectory = $dist }
$OutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
$setup = Join-Path $OutputDirectory "Life-WPF-$Version-x64-setup.exe"
if (Test-Path -LiteralPath $setup) { throw "An installer for $Version already exists at $setup." }
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null

# Use the Windows temporary directory for vpk, even when the checkout is under WSL.
$staging = Join-Path ([System.IO.Path]::GetTempPath()) "LifeWpf-$([guid]::NewGuid())"
$publish = Join-Path $staging 'app'
$releases = Join-Path $staging 'releases'
Push-Location $desktop
try {
    dotnet publish desktop-v2.csproj -c Release -r win-x64 --self-contained true `
        "-p:Version=$Version" "-p:DesktopReleasePublicKey=$PublicKey" -p:DebugType=None -o $publish
    if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed ($LASTEXITCODE)." }

    $pack = @('pack', '--packId', 'LifeWpf', '--packVersion', $Version, '--packDir', $publish,
        '--outputDir', $releases, '--channel', 'stable', '--runtime', 'win-x64',
        '--packTitle', 'Life for Windows', '--mainExe', 'Life.exe', '--icon', (Join-Path $desktop 'Life.ico'),
        '--instLocation', 'PerUser', '--shortcuts', 'StartMenuRoot', '--delta', 'None', '--noPortable')
    if ($Vpk) {
        & $Vpk @pack
    } else {
        dotnet tool restore
        if ($LASTEXITCODE -ne 0) { throw "Could not restore the Velopack tool ($LASTEXITCODE)." }
        dotnet tool run vpk -- @pack
    }
    if ($LASTEXITCODE -ne 0) { throw "Velopack packaging failed ($LASTEXITCODE)." }

    $installer = Join-Path $releases 'LifeWpf-stable-Setup.exe'
    $feed = Join-Path $releases 'releases.stable.json'
    $package = Join-Path $releases "LifeWpf-$Version-stable-full.nupkg"
    foreach ($file in @($installer, $package)) {
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Expected Velopack output is missing: $file." }
    }
    Copy-Item -LiteralPath $feed, $package -Destination $OutputDirectory
    Copy-Item -LiteralPath $installer -Destination $setup
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $setup).Hash
    "$hash  $(Split-Path $setup -Leaf)" | Set-Content -Encoding ascii "$setup.sha256"
    Write-Output $setup
} finally {
    Pop-Location
    if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
}
