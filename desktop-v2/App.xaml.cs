using System.Security.Principal;
using System.ComponentModel;
using System.Diagnostics;
using System.Net.NetworkInformation;
using System.Windows;
using System.Windows.Threading;
using desktop_v2.ViewModels;
using desktop_v2.Windows;
using Microsoft.Win32;

namespace desktop_v2;

public partial class App : Application
{
    private Mutex? instance;
    private bool ownsInstance;
    private EventWaitHandle? activation;
    private RegisteredWaitHandle? activationWait;
    private GlobalShortcut? shortcut;
    private LifeViewModel? viewModel;
    private MainWindow? window;
    private WindowState lastVisibleWindowState = WindowState.Normal;
    private Tray? tray;
    private DesktopUpdates? updates;
    private DispatcherTimer? timer;
    private DateTimeOffset lastTick;
    private bool suspended;
    private bool quitting;
    private bool preparingExit;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        using var identity = WindowsIdentity.GetCurrent();
        var appInstance = SecuritySession.IsolatedPilot ? "Life.Wpf.SecurityPilot" : "Life.Wpf";
        var instanceName = $@"Local\{appInstance}.{identity.User!.Value}";
        activation = new EventWaitHandle(false, EventResetMode.AutoReset, instanceName + ".Activate");
        instance = new Mutex(true, instanceName, out ownsInstance);
        if (e.Args.Contains("--installer-status"))
        {
            Shutdown(ownsInstance ? 0 : 2);
            return;
        }
        if (!ownsInstance)
        {
            if (!e.Args.Contains("--background"))
                activation.Set();
            Shutdown();
            return;
        }

        if (!e.Args.Contains(BackgroundRecovery.Supervised))
        {
            try { BackgroundRecovery.Start(); }
            catch (Win32Exception) { Trace.TraceWarning("Life background recovery could not start."); }
        }

        shortcut = new GlobalShortcut(() => Open());
        viewModel = new LifeViewModel(new LocalSettings(), shortcut);
        WorkspaceTheme.Apply(viewModel.Appearance);
        viewModel.PropertyChanged += ApplyAppearance;
        updates = new DesktopUpdates(() => RequestExit(restartToUpdate: true));
        window = new MainWindow(viewModel);
        window.UpdatesPanel.DataContext = updates;
        MainWindow = window;
        window.StateChanged += (_, _) =>
        {
            if (window.WindowState != WindowState.Minimized)
                lastVisibleWindowState = window.WindowState;
            else if (!quitting && window.IsVisible)
                HideToTray();
        };
        window.Closing += (_, close) =>
        {
            if (quitting)
                window.RememberBounds();
            else
            {
                close.Cancel = true;
                HideToTray();
            }
        };
        tray = new Tray(() => { window.OpenToday(); Open(); }, ToggleWindow, () => Open(settings: true), () => viewModel.RefreshCommand.Execute(null),
            () => viewModel.CancelPcCommand.Execute(null), () => RequestExit(restartToUpdate: false), viewModel.OpenElectricityOnWeb);
        viewModel.Notify += tray.Show;
        viewModel.ReleaseAvailable += version => updates.Check(version);
        updates.UpdateReady += version => tray.Show("Life-ийн шинэчлэлт бэлэн", $"{version} хувилбарыг суулгахаар Life автоматаар дахин эхэлнэ.");
        viewModel.PcCountdownStarted += () =>
        {
            Open(settings: true);
            window.ShowShutdownCountdown();
        };
        viewModel.StatusChanged += UpdateTray;
        Activated += (_, _) => viewModel?.SetPrivateActive(true);
        Deactivated += (_, _) => viewModel?.SetPrivateActive(false);
        activationWait = ThreadPool.RegisterWaitForSingleObject(activation,
            (_, _) => Dispatcher.InvokeAsync(() => Open()), null, Timeout.Infinite, executeOnlyOnce: false);
        SystemEvents.SessionSwitch += SessionChanged;
        SystemEvents.PowerModeChanged += PowerModeChanged;
        NetworkChange.NetworkAvailabilityChanged += NetworkAvailabilityChanged;
        SystemEvents.UserPreferenceChanged += UserPreferenceChanged;
        lastTick = DateTimeOffset.UtcNow;
        timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        timer.Tick += Tick;
        timer.Start();
        if (!e.Args.Contains("--background"))
            Open();
        Dispatcher.InvokeAsync(() =>
        {
            viewModel.Initialize();
            if (!viewModel.IsConnected && window.IsVisible && !(viewModel.PrivateWorkspace && viewModel.Connecting))
                window.OpenSettings();
        });
        Dispatcher.InvokeAsync(() => updates.Check());
    }

    private void ApplyAppearance(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(LifeViewModel.Appearance) && viewModel is { } vm)
            WorkspaceTheme.Apply(vm.Appearance);
    }

    private void UserPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
    {
        if (e.Category is UserPreferenceCategory.General or UserPreferenceCategory.Accessibility or UserPreferenceCategory.Color)
            Dispatcher.InvokeAsync(() => { if (viewModel is { } vm) WorkspaceTheme.Apply(vm.Appearance); });
    }

    private void UpdateTray() => tray?.Update(viewModel!.Heater, viewModel.IsConnected, viewModel.PcCountdown);

    private void HideToTray()
    {
        window!.RememberBounds();
        window.Hide();
    }

    private void ToggleWindow()
    {
        if (quitting || window is null)
            return;
        if (window.IsVisible)
            HideToTray();
        else
            Open();
    }

    private void Open(bool settings = false)
    {
        if (window is null || quitting)
            return;
        if (settings)
            window.OpenSettings();
        window.Show();
        if (window.WindowState == WindowState.Minimized)
            window.WindowState = lastVisibleWindowState;
        window.Activate();
    }

    private void Tick(object? sender, EventArgs e)
    {
        var now = DateTimeOffset.UtcNow;
        var gap = now < lastTick || now - lastTick > TimeSpan.FromSeconds(90);
        lastTick = now;
        if (suspended)
            return;
        if (gap)
        {
            viewModel?.PrepareForResume();
            viewModel?.Resume();
            updates?.Check();
        }
        else
            viewModel?.Tick();
        if (updates is { CanApplyAutomatically: true } && CanInstallUpdate())
            RequestExit(restartToUpdate: true);
    }

    private void SessionChanged(object sender, SessionSwitchEventArgs e) =>
        Dispatcher.InvokeAsync(() => viewModel?.SetPrivateActive(
            e.Reason == SessionSwitchReason.SessionUnlock && window?.IsActive == true));

    private void PowerModeChanged(object sender, PowerModeChangedEventArgs e) => Dispatcher.InvokeAsync(() =>
    {
        if (e.Mode == PowerModes.Suspend)
        {
            suspended = true;
            viewModel?.PrepareForResume();
        }
        else if (e.Mode == PowerModes.Resume)
        {
            suspended = false;
            lastTick = DateTimeOffset.UtcNow;
            viewModel?.Resume();
            updates?.Check();
        }
    });

    private bool CanInstallUpdate() => !quitting && !suspended && window is { HasOpenEdits: false } &&
        viewModel is { HasOpenEdits: false };

    private void NetworkAvailabilityChanged(object? sender, NetworkAvailabilityEventArgs e)
    {
        if (e.IsAvailable) Dispatcher.InvokeAsync(() => { if (!suspended && !quitting) viewModel?.NetworkAvailable(); });
    }

    private async void RequestExit(bool restartToUpdate)
    {
        if (preparingExit || quitting || (restartToUpdate && updates is not { HasUpdate: true }))
            return;
        if (updates is { HasUpdate: true })
        {
            if (!CanInstallUpdate())
            {
                MessageBox.Show("Шинэчлэлт суулгахын өмнө өөрчлөлтөө хадгалаад нээлттэй цонхнуудаа хаана уу.",
                    "Life-ийн шинэчлэлт", MessageBoxButton.OK, MessageBoxImage.Information);
                return;
            }
            preparingExit = true;
            var applied = await updates.ApplyAsync(restartToUpdate, CanInstallUpdate,
                () => window is { IsVisible: false } or { WindowState: WindowState.Minimized } ? ["--background"] : null);
            preparingExit = false;
            if (!applied && (restartToUpdate || !CanInstallUpdate()))
                return;
        }
        quitting = true;
        Shutdown();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        quitting = true;
        SystemEvents.SessionSwitch -= SessionChanged;
        SystemEvents.PowerModeChanged -= PowerModeChanged;
        NetworkChange.NetworkAvailabilityChanged -= NetworkAvailabilityChanged;
        SystemEvents.UserPreferenceChanged -= UserPreferenceChanged;
        timer?.Stop();
        activationWait?.Unregister(null);
        updates?.Dispose();
        viewModel?.Dispose();
        tray?.Dispose();
        shortcut?.Dispose();
        activation?.Dispose();
        if (ownsInstance)
            instance?.ReleaseMutex();
        instance?.Dispose();
        base.OnExit(e);
    }
}
