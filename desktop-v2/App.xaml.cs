using System.Security.Principal;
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
    private Tray? tray;
    private DispatcherTimer? timer;
    private DateTimeOffset lastTick;
    private bool suspended;
    private bool quitting;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        using var identity = WindowsIdentity.GetCurrent();
        var instanceName = $@"Local\Life.Wpf.{identity.User!.Value}";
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

        shortcut = new GlobalShortcut(() => Open());
        viewModel = new LifeViewModel(new LocalSettings(), shortcut);
        window = new MainWindow(viewModel);
        MainWindow = window;
        window.Closing += (_, close) =>
        {
            if (!quitting)
            {
                close.Cancel = true;
                window.Hide();
            }
        };
        tray = new Tray(() => Open(), () => Open(settings: true), () => viewModel.RefreshCommand.Execute(null),
            () => viewModel.CancelPcCommand.Execute(null), Quit);
        viewModel.Notify += tray.Show;
        viewModel.PcCountdownStarted += () =>
        {
            Open(settings: true);
            window.ShowShutdownCountdown();
        };
        viewModel.StatusChanged += UpdateTray;
        activationWait = ThreadPool.RegisterWaitForSingleObject(activation,
            (_, _) => Dispatcher.InvokeAsync(() => Open()), null, Timeout.Infinite, executeOnlyOnce: false);
        SystemEvents.PowerModeChanged += PowerModeChanged;
        lastTick = DateTimeOffset.UtcNow;
        timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        timer.Tick += Tick;
        timer.Start();
        if (!e.Args.Contains("--background"))
            Open();
        Dispatcher.InvokeAsync(viewModel.Initialize);
    }

    private void UpdateTray() => tray?.Update(viewModel!.Heater, viewModel.IsConnected, viewModel.PcCountdown);

    private void Open(bool settings = false)
    {
        if (window is null || quitting)
            return;
        if (settings)
            window.OpenSettings();
        window.Show();
        if (window.WindowState == WindowState.Minimized)
            window.WindowState = WindowState.Normal;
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
        }
        else
            viewModel?.Tick();
    }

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
        }
    });

    private void Quit()
    {
        quitting = true;
        Shutdown();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        quitting = true;
        SystemEvents.PowerModeChanged -= PowerModeChanged;
        timer?.Stop();
        activationWait?.Unregister(null);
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
