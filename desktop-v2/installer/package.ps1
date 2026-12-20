param(
    [ValidatePattern('^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$')]
    [string]$Version,
    [string]$OutputDirectory,
    [string]$PublicKey = $env:DESKTOP_RELEASE_PUBLIC_KEY,
    [string]$Vpk,
    [string]$SecurityV2Issuer,
    [string]$SecurityV2Hub,
    [string]$SecurityV2NativeLibrary,
    [switch]$SecurityV2EncryptedOnly,
    [switch]$IsolatedPilot,
    [switch]$UpdateTest,
    [string]$SignParameters
)

$ErrorActionPreference = 'Stop'
if ($UpdateTest -and (!$IsolatedPilot -or !$PublicKey)) { throw 'The update test requires an isolated pilot and its release public key.' }
$desktop = Split-Path $PSScriptRoot -Parent
$dist = Join-Path $desktop 'dist'
$name = if ($IsolatedPilot) { "Life-WPF-Security-Pilot" } else { "Life-WPF" }
if (!$Version) {
    $versionPattern = '^' + [regex]::Escape($name) + '-(\d+\.\d+\.\d+)-x64-setup\.exe$'
    $last = Get-ChildItem -LiteralPath $dist -Filter "$name-*-x64-setup.exe" -ErrorAction SilentlyContinue |
        ForEach-Object {
            if ($_.Name -match $versionPattern) { [version]$Matches[1] }
        } | Sort-Object -Descending | Select-Object -First 1
    $Version = if ($last) { "$($last.Major).$($last.Minor).$($last.Build + 1)" } else { '0.1.7' }
}
if (!$OutputDirectory) { $OutputDirectory = $dist }
$OutputDirectory = [System.IO.Path]::GetFullPath($OutputDirectory)
$packId = if ($IsolatedPilot) { "LifeWpfSecurityPilot" } else { "LifeWpf" }
$channel = if ($IsolatedPilot) { "security-pilot" } else { "stable" }
$title = if ($IsolatedPilot) { "Life Security Pilot" } else { "Life for Windows" }
$setup = Join-Path $OutputDirectory "$name-$Version-x64-setup.exe"
if (Test-Path -LiteralPath $setup) { throw "An installer for $Version already exists at $setup." }
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null

# Use the Windows temporary directory for vpk, even when the checkout is under WSL.
$staging = Join-Path ([System.IO.Path]::GetTempPath()) "LifeWpf-$([guid]::NewGuid())"
$publish = Join-Path $staging 'app'
$releases = Join-Path $staging 'releases'
Push-Location $desktop
try {
    $security = @()
    if ($IsolatedPilot -and !$SecurityV2Issuer) { throw "A security pilot requires an issuer." }
    if ($SecurityV2EncryptedOnly -or $SecurityV2Issuer -or $SecurityV2Hub -or $SecurityV2NativeLibrary) {
        if (!$SecurityV2Issuer -or !$SecurityV2Hub -or !$SecurityV2NativeLibrary) {
            throw "Specify both Security V2 HTTPS origins and the native library."
        }
        $security = @("-p:SecurityV2Issuer=$SecurityV2Issuer", "-p:SecurityV2Hub=$SecurityV2Hub",
            "-p:SecurityV2NativeLibrary=$SecurityV2NativeLibrary")
        if ($SecurityV2EncryptedOnly) { $security += "-p:SecurityV2EncryptedOnly=true" }
        if ($IsolatedPilot) { $security += "-p:SecurityV2Isolated=true" }
        if ($UpdateTest) { $security += "-p:SecurityV2UpdateTest=true" }
    }
    dotnet publish desktop-v2.csproj -c Release -r win-x64 --self-contained true `
        "-p:Version=$Version" "-p:DesktopReleasePublicKey=$PublicKey" -p:DebugType=None -o $publish @security
    if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed ($LASTEXITCODE)." }

    $pack = @('pack', '--packId', $packId, '--packVersion', $Version, '--packDir', $publish,
        '--outputDir', $releases, '--channel', $channel, '--runtime', 'win-x64',
        '--packTitle', $title, '--mainExe', 'Life.exe', '--icon', (Join-Path $desktop 'Life.ico'),
        '--instLocation', 'PerUser', '--shortcuts', 'StartMenuRoot', '--delta', 'None', '--noPortable')
    if ($SecurityV2NativeLibrary) { $pack += @('--framework', 'vcredist144-x64') }
    if ($SignParameters) { $pack += @('--signParams', $SignParameters) }
    if ($Vpk -and $Vpk.EndsWith(".dll", [StringComparison]::OrdinalIgnoreCase)) {
        dotnet $Vpk @pack
    } elseif ($Vpk) {
        & $Vpk @pack
    } else {
        dotnet tool restore
        if ($LASTEXITCODE -ne 0) { throw "Could not restore the Velopack tool ($LASTEXITCODE)." }
        dotnet tool run vpk -- @pack
    }
    if ($LASTEXITCODE -ne 0) { throw "Velopack packaging failed ($LASTEXITCODE)." }

    $installer = Join-Path $releases "$packId-$channel-Setup.exe"
    $feed = Join-Path $releases "releases.$channel.json"
    $package = Join-Path $releases "$packId-$Version-$channel-full.nupkg"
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
