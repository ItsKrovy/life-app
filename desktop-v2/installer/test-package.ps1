param(
    [Parameter(Mandatory)]
    [string]$Installer
)

$ErrorActionPreference = 'Stop'
$Installer = (Resolve-Path -LiteralPath $Installer).Path
$expectedHash = (Get-Content -LiteralPath "$Installer.sha256" -Raw).Trim().Split(' ')[0]
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $Installer).Hash -ne $expectedHash) {
    throw 'The installer does not match its SHA-256 file.'
}
if ((Split-Path $Installer -Leaf) -notmatch '^Life-WPF-(\d+\.\d+\.\d+)-x64-setup\.exe$') {
    throw 'Unexpected installer filename.'
}
$version = $Matches[1]
$install = Join-Path $env:LOCALAPPDATA 'LifeWpf'
$registration = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\LifeWpf'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Life for Windows.lnk'
$exe = Join-Path $install 'current\Life.exe'
$updater = Join-Path $install 'Update.exe'

if ((Test-Path -LiteralPath $install) -or (Test-Path $registration) -or (Test-Path -LiteralPath $shortcut)) {
    throw 'The installer smoke test requires a Windows profile without Life WPF installed.'
}

function Invoke-CheckedProcess($path, $arguments, $allowedExitCodes = @(0)) {
    $process = Start-Process -FilePath $path -ArgumentList $arguments -PassThru
    if (!$process.WaitForExit(120000)) {
        Stop-Process -Id $process.Id
        throw "$(Split-Path $path -Leaf) timed out."
    }
    if ($process.ExitCode -notin $allowedExitCodes) { throw "$(Split-Path $path -Leaf) exited with $($process.ExitCode)." }
}

$staging = Join-Path ([System.IO.Path]::GetTempPath()) "LifeWpfSetupSmoke-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $staging | Out-Null
try {
    Copy-Item -LiteralPath $Installer -Destination $staging
    Invoke-CheckedProcess (Join-Path $staging (Split-Path $Installer -Leaf)) '--silent'
    if (!(Test-Path -LiteralPath $exe) -or !(Test-Path -LiteralPath $shortcut) -or
        !(Test-Path $registration) -or (Get-ItemProperty $registration).DisplayVersion -ne $version) {
        throw 'Installer did not add the expected executable, shortcut and registration.'
    }
    Invoke-CheckedProcess $exe '--installer-status' @(0, 2)
} finally {
    if (Test-Path -LiteralPath $updater) { Invoke-CheckedProcess $updater 'uninstall --silent' }
    Remove-Item -LiteralPath $staging -Recurse -Force
}
if ((Test-Path -LiteralPath $shortcut) -or (Test-Path $registration)) {
    throw 'Uninstall left a shortcut or registration.'
}
Write-Output 'Per-user installer and uninstall smoke test passed.'
