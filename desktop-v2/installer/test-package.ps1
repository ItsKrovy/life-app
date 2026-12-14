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
$startup = 'Software\Microsoft\Windows\CurrentVersion\Run'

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

function Get-InstalledLife {
    Get-CimInstance Win32_Process -Filter "Name = 'Life.exe'" | Where-Object { $_.ExecutablePath -eq $exe }
}

function Get-LifeStartup {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($startup)
    if ($key) {
        try { return $key.GetValue('Life WPF') }
        finally { $key.Dispose() }
    }
}

function Wait-InstalledLife($arguments) {
    for ($attempt = 0; $attempt -lt 80; ++$attempt) {
        $lifeProcess = Get-InstalledLife | Where-Object { $_.CommandLine -like $arguments } | Select-Object -First 1
        if ($lifeProcess) { return $lifeProcess }
        Start-Sleep -Milliseconds 250
    }
    throw "Life did not start with the expected arguments ($arguments)."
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
    $running = Get-InstalledLife | Where-Object { $_.CommandLine -notlike '* --watch-life *' } | Select-Object -First 1
    if (!$running) { Start-Process -FilePath $exe -ArgumentList '--background' }
    $watcher = Wait-InstalledLife '* --watch-life *'
    if ($watcher.CommandLine -notmatch '\s--watch-life\s+(\d+)\s') {
        throw 'Life recovery did not name the process it supervises.'
    }
    $runningPid = [int]$Matches[1]
    for ($attempt = 0; $attempt -lt 80; ++$attempt) {
        if (Get-LifeStartup) { break }
        Start-Sleep -Milliseconds 250
    }
    if ($attempt -eq 80) { throw 'Life did not register background startup for the current user.' }
    Stop-Process -Id $runningPid -Force
    $null = Wait-InstalledLife '* --background --supervised*'
} finally {
    Get-InstalledLife | Where-Object { $_.CommandLine -like '* --watch-life *' } | ForEach-Object {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Get-InstalledLife | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $updater) { Invoke-CheckedProcess $updater 'uninstall --silent' }
    Remove-Item -LiteralPath $staging -Recurse -Force
}
if ((Test-Path -LiteralPath $shortcut) -or (Test-Path $registration) -or (Get-LifeStartup)) {
    throw 'Uninstall left a shortcut, registration or startup entry.'
}
Write-Output 'Per-user install, background crash recovery and uninstall smoke test passed.'
