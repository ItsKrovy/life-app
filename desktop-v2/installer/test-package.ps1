param(
    [Parameter(Mandatory)]
    [string]$Installer,
    [string]$UpgradeInstaller
)

$ErrorActionPreference = 'Stop'
$install = Join-Path $env:LOCALAPPDATA 'Programs\Life WPF'
$exe = Join-Path $install 'Life.exe'
$uninstaller = Join-Path $install 'Uninstall.exe'
$registration = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\LifeWpf'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Life for Windows (WPF).lnk'
if ((Test-Path -LiteralPath $install) -or (Test-Path $registration) -or (Test-Path -LiteralPath $shortcut)) {
    throw 'The smoke test needs a Windows profile without a WPF installation.'
}

function Run-Setup($path, $expected = 0) {
    $process = Start-Process -FilePath (Resolve-Path -LiteralPath $path).Path -ArgumentList '/S' -Wait -PassThru
    if ($process.ExitCode -ne $expected) { throw "$(Split-Path $path -Leaf) exited with $($process.ExitCode)" }
}

$background = $null
try {
    Run-Setup $Installer
    if (!(Test-Path -LiteralPath $exe) -or !(Test-Path -LiteralPath $shortcut) -or !(Test-Path $registration)) {
        throw 'Installer did not add the executable, Start menu shortcut, and uninstall entry.'
    }

    $probe = Start-Process -FilePath $exe -ArgumentList '--installer-status' -Wait -PassThru
    if ($probe.ExitCode -ne 0) { throw 'Self-contained app did not start.' }

    if ($UpgradeInstaller) {
        $before = (Get-ItemProperty $registration).DisplayVersion
        $beforeHash = (Get-FileHash -LiteralPath $exe).Hash
        $background = Start-Process -FilePath $exe -ArgumentList '--background' -PassThru
        $running = $false
        for ($iteration = 0; $iteration -lt 10; $iteration++) {
            $probe = Start-Process -FilePath $exe -ArgumentList '--installer-status' -Wait -PassThru
            if ($probe.ExitCode -eq 2) { $running = $true; break }
            Start-Sleep -Milliseconds 200
        }
        if (!$running -or $background.HasExited) { throw 'Background launch did not claim the instance.' }
        Run-Setup $UpgradeInstaller 2
        if ((Get-ItemProperty $registration).DisplayVersion -ne $before -or
            (Get-FileHash -LiteralPath $exe).Hash -ne $beforeHash) {
            throw 'The blocked upgrade changed the installed app.'
        }
        Stop-Process -Id $background.Id
        $background.WaitForExit(10000) | Out-Null
        Run-Setup $UpgradeInstaller
        if ((Get-ItemProperty $registration).DisplayVersion -eq $before) { throw 'The upgrade version did not change.' }
    }
}
finally {
    if ($background -and !$background.HasExited) { Stop-Process -Id $background.Id }
    if (Test-Path -LiteralPath $uninstaller) { Run-Setup $uninstaller }
}

if ((Test-Path -LiteralPath $install) -or (Test-Path -LiteralPath $shortcut) -or (Test-Path $registration)) {
    throw 'Uninstall left installed files, shortcuts, or registration.'
}
Write-Output 'Per-user installer smoke test passed.'
