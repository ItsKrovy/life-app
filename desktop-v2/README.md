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

On Windows with NSIS installed, run these commands from the repository root.

```powershell
./desktop-v2/installer/package.ps1 -Version 0.1.0
./desktop-v2/installer/test-package.ps1 -Installer desktop-v2/dist/Life-WPF-0.1.0-x64-setup.exe
```

The package script creates a self-contained x64 installer and a SHA-256 file
in `desktop-v2/dist`. The hash checks file integrity. The test installer is
unsigned and has its own Windows install location, Start menu shortcut, and
uninstall entry. To replace a running build, use Quit Life in the tray first.

1. In the previous Life app, disable Start with Windows and quit from the tray.
   Keep the old installer and settings for rollback.
2. In WPF Settings, choose Import settings from previous Life if the option
   appears. Review the imported server, notification preferences, startup
   choice, and shortcut. Save the preferences and shortcut when ready.
3. Enter the Android mobile secret and validate the connection.
4. To roll back, disable WPF startup and quit from its tray, then start the
   previous Life app and restore its startup option. If uninstalling WPF,
   disconnect from Settings first to clear the WPF credential and cache.

## Remote PC shutdown

Remote shutdown starts off. To use it, connect Life, give the PC a name, and
enable the registration in WPF Settings. Android uses the existing Remote PC
shutdown screen. Disable the old app's PC registration before enabling WPF.
While a request is pending, Settings and the tray offer Cancel shutdown.

The automated Windows fixtures use a fake executor. The actual shutdown and
rollback of the Android registration need a designated Windows test PC.
