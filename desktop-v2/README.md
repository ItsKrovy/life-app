# Life for Windows

Build and run with the .NET 10 SDK on Windows.

```powershell
dotnet build desktop-v2/desktop-v2.slnx -c Release
dotnet run --project desktop-v2/Tests/Life.Tests.csproj -c Release --no-build
dotnet run --project desktop-v2/desktop-v2.csproj -c Release --no-build
```

Open Settings and enter the Life server origin and the same mobile secret used on
Android. A connection must pass the snapshot request before being saved in
Windows Credential Manager. The dashboard uses the Asia/Ulaanbaatar calendar.
Use Refresh to retry a failed sync. Only the background schedule and deduplication
state are stored on disk.

The window closes to the tray. Use Quit Life in the tray to exit. Windows startup,
the global shortcut and notification filters are in Settings. To check quiet
startup manually, run the built `Life.exe --background`, then launch it again
without the flag.

The Heater screen reads and saves through `/api/kotlin?module=status`. Deploy
the compatible web backend before checking edits across devices. Local heater
state uses the accepted schedule. During a conflict, **Use latest** loads the
other device's version, and **Keep my edits** prepares a new save against it.

[Workflow inventory and acceptance checks](WORKFLOWS.md)

## Local installer and migration

Run these commands from the repository root on Windows.

```powershell
./desktop-v2/installer/package.ps1
./desktop-v2/installer/test-update.ps1
```

The package script restores the pinned Velopack tool and creates a self-contained
x64 setup, its SHA-256 file, and a full update package in `desktop-v2/dist`.
It chooses the next local patch when you omit `-Version`. A local installer built
without the production public signing key has automatic updates disabled.

To move from the earlier WPF NSIS installer, disable **Start with Windows**, use
**Quit Life** in the tray, and uninstall the old WPF entry through Windows Settings.
Install the published Velopack setup and re-enable startup from its Settings.
The WPF credential in Windows Credential Manager and settings under
`%LOCALAPPDATA%\Life\Windows` carry over.

To move from the Tauri app, disable its startup option and exit it first. Use
**Import settings from previous Life** in the WPF app. Review and save the
preferences and shortcut, then validate the connection with your mobile secret.

[Release setup, verification and recovery](release/README.md)

## Remote PC shutdown

Remote shutdown starts off. To use it, connect Life, give the PC a name, and
enable the registration in WPF Settings. Android uses the existing Remote PC
shutdown screen. Disable the old app's PC registration before enabling WPF.
While a request is pending, Settings and the tray offer Cancel shutdown.

The automated Windows fixtures use a fake executor. The actual shutdown and
rollback of the Android registration need a designated Windows test PC.
