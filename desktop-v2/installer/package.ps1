param(
    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$Version = '0.1.0',
    [string]$MakeNsis = "${env:ProgramFiles(x86)}\NSIS\makensis.exe"
)

$ErrorActionPreference = 'Stop'
$desktop = Split-Path $PSScriptRoot -Parent
$dist = Join-Path $desktop 'dist'
$publish = Join-Path $dist 'win-x64'
$setup = Join-Path $dist "Life-WPF-$Version-x64-setup.exe"
$publishArgs = @(
    'publish', (Join-Path $desktop 'desktop-v2.csproj'), '-c', 'Release', '-r', 'win-x64',
    '--self-contained', 'true', '-p:PublishSingleFile=true', '-p:IncludeNativeLibrariesForSelfExtract=true',
    '-p:DebugType=None', "-p:Version=$Version", '-o', $publish
)

dotnet @publishArgs
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed ($LASTEXITCODE)" }

& $MakeNsis /V3 "/DLIFE_VERSION=$Version" "/DLIFE_EXE=$publish\Life.exe" "/DOUTPUT_EXE=$setup" (Join-Path $PSScriptRoot 'Life.nsi')
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $setup -PathType Leaf)) {
    throw 'NSIS did not produce the installer.'
}

$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $setup).Hash
"$hash  $(Split-Path $setup -Leaf)" | Set-Content -Encoding ascii "$setup.sha256"
