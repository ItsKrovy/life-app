param([string]$Vpk)

$ErrorActionPreference = 'Stop'
$desktop = Split-Path $PSScriptRoot -Parent
$id = 'LifeWpfUpdateSmoke'
$workspace = Join-Path ([System.IO.Path]::GetTempPath()) "$id-$([guid]::NewGuid())"
$install = Join-Path $workspace 'installed'
$app = Join-Path $workspace 'app'
$fixture = Join-Path $workspace 'settings.json'
$exe = Join-Path $install 'current\Life.Tests.exe'
$updater = Join-Path $install 'Update.exe'
$registration = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$id"
if (Test-Path $registration) { throw "Uninstall the existing $id test fixture before running the test." }

Push-Location $desktop
try {
    if (!$Vpk) {
        dotnet tool restore
        if ($LASTEXITCODE -ne 0) { throw 'Could not restore Velopack.' }
    }
    foreach ($version in @('0.0.1', '0.0.2')) {
        dotnet publish Tests/Life.Tests.csproj -c Release -r win-x64 --self-contained true "-p:Version=$version" -o $app
        if ($LASTEXITCODE -ne 0) { throw 'Could not publish the update test harness.' }
        $output = Join-Path $workspace $version
        $pack = @('pack', '--packId', $id, '--packVersion', $version, '--packDir', $app,
            '--outputDir', $output, '--channel', 'stable', '--runtime', 'win-x64', '--mainExe', 'Life.Tests.exe',
            '--shortcuts', 'None', '--delta', 'None', '--noPortable')
        if ($Vpk) { & $Vpk @pack } else { dotnet tool run vpk -- @pack }
        if ($LASTEXITCODE -ne 0) { throw 'Could not package the update test harness.' }
    }

    $setup = Join-Path $workspace "0.0.1\$id-stable-Setup.exe"
    $feed = Join-Path $workspace '0.0.2\releases.stable.json'
    $process = Start-Process -FilePath $setup -ArgumentList "--silent --installto `"$install`"" -Wait -PassThru
    if ($process.ExitCode -ne 0 -or !(Test-Path -LiteralPath $exe)) { throw 'Could not install the base version.' }
    Set-Content -LiteralPath $fixture -Value 'preserved'
    & $exe --update-smoke $feed
    if ($LASTEXITCODE -ne 0) { throw "The installed update test failed ($LASTEXITCODE)." }

    $dll = Join-Path $install 'current\Life.Tests.dll'
    $updated = $false
    for ($attempt = 0; $attempt -lt 120; ++$attempt) {
        try {
            if ([Reflection.AssemblyName]::GetAssemblyName($dll).Version -eq [version]'0.0.2.0') {
                $updated = $true
                break
            }
        } catch [System.IO.FileNotFoundException] { }
        Start-Sleep -Milliseconds 500
    }
    if (!$updated) { throw 'Velopack did not apply the update after exit.' }
    if ((Get-Content -LiteralPath $fixture) -ne 'preserved') { throw 'The fixture settings changed.' }
    Write-Output 'Windows installed update, failed download recovery and deferred apply passed.'
} finally {
    if (Test-Path -LiteralPath $updater) {
        Start-Process -FilePath $updater -ArgumentList 'uninstall --silent' -Wait
    }
    Pop-Location
    if (Test-Path -LiteralPath $workspace) { Remove-Item -LiteralPath $workspace -Recurse -Force }
}
