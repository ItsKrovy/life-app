using System.Net.Http;
using System.ComponentModel;
using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.Runtime.CompilerServices;
using System.Security;
using System.Text.Json;
using Life.Core;
using desktop_v2.Windows;

namespace desktop_v2.ViewModels;

internal sealed record TableRow(string Description, string Detail, string Amount, string Date);
internal sealed record SpendingCard(string Label, string Value);
internal sealed record SteamRow(string Title, string Price, string Sale, ActionCommand OpenStore);

internal sealed class LifeViewModel : INotifyPropertyChanged, IDisposable
{
    private readonly LocalSettings settings;
    private readonly GlobalShortcut shortcut;
    private readonly LifeApi api = new();
    private readonly Pusher pusher = new();
    private readonly CancellationTokenSource lifetime = new();
    private LifeConnection? connection;
    private SyncSession? session;
    private bool editorRequested;
    private RemoteShutdown? remote;
    private string pcName = Environment.MachineName;
    private string remoteError = "";
    public HeaterEditor? Editor { get; private set; }
    private Preferences preferences = new();
    private bool disposed;
    private bool connecting;
    private string connectionMessage = "";
    private string preferencesMessage = "";
    private string heater = "No schedule available";
    private string fasting = "";
    private string shortcutText = "";
    private string server = LifeConnection.DefaultServer;

    public LifeViewModel(LocalSettings settings, GlobalShortcut shortcut)
    {
        this.settings = settings;
        this.shortcut = shortcut;
        RefreshCommand = new ActionCommand(Refresh, () => IsConnected);
        DisconnectCommand = new ActionCommand(Disconnect, () => IsConnected && !Connecting);
        SavePreferencesCommand = new ActionCommand(SavePreferences);
        SaveShortcutCommand = new ActionCommand(SaveShortcut);
        DisableShortcutCommand = new ActionCommand(DisableShortcut);
        ImportSettingsCommand = new ActionCommand(ImportSettings);
        EnablePcCommand = new ActionCommand(() => _ = ConfigurePcAsync(true), () => IsConnected && remote?.SettingUp != true);
        DisablePcCommand = new ActionCommand(() => _ = ConfigurePcAsync(false), () => remote is { SettingUp: false });
        CancelPcCommand = new ActionCommand(() => remote?.CancelLocal("Shutdown canceled on this PC."), () => remote?.HasCountdown == true);
        TestNotificationCommand = new ActionCommand(() => Notify?.Invoke(new(AlertKind.Document,
            "Life test notification", "Windows notifications are working.")));
    }

    public ActionCommand RefreshCommand { get; }
    public ActionCommand DisconnectCommand { get; }
    public ActionCommand SavePreferencesCommand { get; }
    public ActionCommand SaveShortcutCommand { get; }
    public ActionCommand DisableShortcutCommand { get; }
    public ActionCommand EnablePcCommand { get; }
    public ActionCommand DisablePcCommand { get; }
    public ActionCommand CancelPcCommand { get; }
    public string PcName { get => pcName; set => Set(ref pcName, value); }
    public string RemoteStatus => remoteError.Length != 0 ? remoteError : remote?.Status ?? "Remote shutdown is off.";
    public bool PcCountdown => remote?.HasCountdown == true;

    public ActionCommand ImportSettingsCommand { get; }
    public bool HasLegacySettings => LocalSettings.HasLegacySettings;
    public ActionCommand TestNotificationCommand { get; }

    public event PropertyChangedEventHandler? PropertyChanged;
    public event Action<Alert>? Notify;
    public event Action? StatusChanged;
    public event Action? ConnectionChanged;
    public event Action? PcCountdownStarted;

    public string Server { get => server; set => Set(ref server, value); }
    public string ShortcutText { get => shortcutText; set => Set(ref shortcutText, value); }
    public string ConnectionMessage { get => connectionMessage; private set => Set(ref connectionMessage, value); }
    public string PreferencesMessage { get => preferencesMessage; private set => Set(ref preferencesMessage, value); }
    public string Heater { get => heater; private set => Set(ref heater, value); }
    public string Fasting { get => fasting; private set => Set(ref fasting, value); }
    public bool Connecting
    {
        get => connecting;
        private set
        {
            Set(ref connecting, value);
            OnChanged(nameof(CanConnect));
            DisconnectCommand.Update();
        }
    }

    public bool CanConnect => !Connecting;
    public bool IsConnected => connection is not null;
    public bool ExpenseAlerts { get; set; } = true;
    public bool HeaterAlerts { get; set; } = true;
    public bool FastingAlerts { get; set; } = true;
    public bool DocumentAlerts { get; set; } = true;
    public bool StartWithWindows { get; set; }

    public string SyncStatus => session switch
    {
        null => "Disconnected",
        { IsRefreshing: true, Current: null } => "Loading dashboard…",
        { IsRefreshing: true } => "Refreshing dashboard…",
        { State: SyncState.Ready } => "Up to date",
        { State: SyncState.Stale } => "Showing last synced data",
        { State: SyncState.Unauthorized } => "Connection unauthorized",
        { State: SyncState.Failed } => "Could not load dashboard",
        _ => "Loading dashboard…",
    };

    public string SyncError => session?.Error ?? "";
    public string CacheError => session?.CacheError ?? "";
    public string CalendarDate => session?.Current?.CalendarDate?.ToString("dddd, MMMM d, yyyy") ?? "";
    public string LastSync => session?.LastSync is { } time ? $"Last synced {time.ToLocalTime():g}" : "Waiting for first sync";
    public string LiveStatus => session?.Live switch
    {
        RealtimeState.Subscribed => "Live updates on",
        RealtimeState.Connecting => "Connecting live updates…",
        RealtimeState.Reconnecting => "Reconnecting live updates…",
        _ => "Live updates unavailable",
    };

    public SpendingCard[] Spending =>
    [
        new("Today", Money(session?.Current?.Spend?.TodayTotal)),
        new("This week", Money(session?.Current?.Spend?.WeekTotal)),
        new("This month", Money(session?.Current?.Spend?.MonthTotal)),
    ];

    public string BalanceTitle => session?.Current?.Spend?.BalanceComparison?.Basis == "bank" ? "Reported bank balance" : "Estimated balance";
    public string Balance => Money(session?.Current?.Spend?.BalanceComparison?.CurrentBalance);
    public string SavingsBalance => Money(session?.Current?.Savings?.Balance);
    public string SavingsDailyInterest => Money(session?.Current?.Savings?.DailyInterest);
    public string SavingsMonthlyInterest => Money(session?.Current?.Savings?.MonthlyNetInterest);
    public string BillsNotice => session?.Current?.Bills?.UnavailableBillIds is { Length: > 0 } items
        ? $"{items.Length} bill(s) are missing exchange rates." : "";

    public ObservableCollection<RecentExpenseRow> Recent { get; } = [];

    public TableRow[] Transactions => (session?.Current?.Spend?.Transactions ?? []).Where(row => row is not null)
        .Select(row => new TableRow(Description(row.Note, row.Category), row.Bank?.Direction == "income" ? "Bank credit"
            : row.Bank is not null ? "Bank debit" : CategoryName(row.Category), Money(row.Amount), row.Date ?? "")).ToArray();
    public TableRow[] Deposits => (session?.Current?.Savings?.DepositHistory ?? []).Where(row => row is not null)
        .OrderByDescending(row => row.Date).Select(row => new TableRow(row.Note ?? "Deposit", "", Money(row.Amount), row.Date ?? "")).ToArray();
    public TableRow[] Bills => (session?.Current?.Bills?.Items ?? []).Where(row => row is not null)
        .OrderBy(row => row.NextDue).Select(row => new TableRow(row.Name, row.Frequency ?? "", Money(row.Amount), row.NextDue)).ToArray();

    public TableRow[] Activity => (session?.Current?.ActionLog?.Entries ?? []).Where(row => row is not null)
        .Select(row => new TableRow(row.Title, row.Detail ?? row.Source ?? "", "", row.At is { } at ? TimeZoneDate(at) : "")).ToArray();
    public TableRow[] Salary => (session?.Current?.SalaryLogs?.Entries ?? []).Where(row => row is not null)
        .OrderByDescending(row => row.Month)
        .Select(row => new TableRow($"Gross {row.GrossUsd:#,##0.00} USD",
            row.ReceivedMnt is null ? "Estimate" : "Received",
            Money(row.ReceivedMnt ?? row.EstimatedMnt), row.Month)).ToArray();

    public SteamRow[] SteamGames => (session?.Current?.SteamWishlist?.Items ?? []).Where(row => row is not null)
        .Select(row =>
        {
            var now = DateTimeOffset.UtcNow;
            static bool Active(SteamSale? sale, DateTimeOffset at) => sale is not null && (sale.EndsAt is null || sale.EndsAt > at);
            var sale = Active(row.ManualSale, now) ? row.ManualSale : Active(row.SteamSale, now) ? row.SteamSale : null;
            var price = sale?.PriceUsdCents ?? row.RegularPriceUsdCents;
            return new SteamRow(row.Name, price is { } cents ? $"{cents / 100m:0.00} USD" : "Price unavailable",
                sale is null ? "" : $"{sale.Percent}% off", new ActionCommand(() => OpenSteam(row.AppId),
                    () => row.AppId is > 0));
        }).ToArray();

    private string browserError = "";
    public string BrowserError { get => browserError; private set => Set(ref browserError, value); }

    private void OpenSteam(uint? appId)
    {
        if (appId is not > 0)
            return;
        try
        {
            Process.Start(new ProcessStartInfo($"https://store.steampowered.com/app/{appId}/") { UseShellExecute = true });
            BrowserError = "";
        }
        catch (Win32Exception) { BrowserError = "Could not open the Steam store in Windows."; }
    }

    public string ExpenseEmpty => session?.Current?.Spend is not null ? "No recent expenses." : EmptyMessage;
    public string TransactionEmpty => session?.Current?.Spend is not null ? "No transactions available." : EmptyMessage;
    public string SavingsEmpty => session?.Current is not null ? "No deposits available." : EmptyMessage;
    public string ActivityEmpty => session?.Current is not null ? "No activity available." : EmptyMessage;
    public string SalaryEmpty => session?.Current is not null ? "No salary entries available." : EmptyMessage;
    public string SteamEmpty => session?.Current is not null ? "No Steam games available." : EmptyMessage;
    public string BillsEmpty => session?.Current is not null ? "No upcoming bills available." : EmptyMessage;
    private string EmptyMessage => IsConnected ? "Waiting for Life data." : "Connect to your Life server in Settings.";

    public void Initialize()
    {
        try { preferences = settings.ReadPreferences(); }
        catch (Exception error) when (IsStorageError(error)) { PreferencesMessage = "Could not read saved Windows preferences."; }
        ExpenseAlerts = preferences.ExpenseAlerts;
        HeaterAlerts = preferences.HeaterAlerts;
        FastingAlerts = preferences.FastingAlerts;
        DocumentAlerts = preferences.DocumentAlerts;
        ShortcutText = preferences.Shortcut ?? "";
        try
        {
            StartWithWindows = LocalSettings.StartsWithWindows();
            if (preferences.Shortcut is { Length: > 0 } hotkey)
                shortcut.Register(hotkey);
        }
        catch (Exception error) when (IsStorageError(error)) { PreferencesMessage = error.Message; }
        foreach (var property in new[] { nameof(ExpenseAlerts), nameof(HeaterAlerts), nameof(FastingAlerts),
                     nameof(DocumentAlerts), nameof(StartWithWindows) })
            OnChanged(property);

        try
        {
            if (settings.ReadConnection() is { } saved)
            {
                Server = saved.ToString();
                OpenSession(saved);
            }
        }
        catch (Exception error) when (IsStorageError(error))
        {
            ConnectionMessage = "Could not open the saved connection. Enter the Life server and secret again.";
        }
    }

    public async Task<bool> ConnectAsync(string enteredSecret)
    {
        if (Connecting || disposed)
            return false;
        Connecting = true;
        ConnectionMessage = "Validating connection…";
        try
        {
            var serverInput = Server;
            var reusable = connection is not null && string.IsNullOrWhiteSpace(enteredSecret);
            var next = LifeConnection.Create(serverInput, reusable ? connection!.Secret : enteredSecret);
            if (reusable && next.Server != connection!.Server)
                throw new ArgumentException("Enter a mobile secret to connect to a different server.");
            if (connection is { } previous && previous.Server == next.Server && previous.Secret == next.Secret)
                next = next with { Scope = previous.Scope };

            var snapshot = await api.SnapshotAsync(next, lifetime.Token);
            if (disposed)
                return false;
            settings.SaveConnection(next);
            if (next.Scope != connection?.Scope)
                TryClearCache();
            Server = next.ToString();
            OpenSession(next, snapshot);
            ConnectionMessage = "Connection saved.";
            return true;
        }
        catch (OperationCanceledException) when (disposed) { return false; }
        catch (Exception error) when (IsStorageError(error)
            || error is LifeApiException or HttpRequestException or OperationCanceledException)
        {
            ConnectionMessage = error is HttpRequestException or OperationCanceledException
                ? "Could not reach the Life server." : error.Message;
            return false;
        }
        finally { Connecting = false; }
    }

    private void OpenSession(LifeConnection saved, Snapshot? validated = null)
    {
        session?.Dispose();
        Recent.Clear();
        Editor?.Dispose();
        remote?.Dispose();
        remote = null;
        remoteError = "";
        PcName = Environment.MachineName;
        connection = saved;
        try
        {
            if (settings.ReadPc(saved.Scope) is { } prior)
                AttachPc(saved, prior);
        }
        catch (Exception error) when (IsStorageError(error))
        {
            remoteError = "Could not read this PC's remote shutdown registration.";
        }
        BackgroundCache? cache = null;
        try { cache = settings.ReadCache(); }
        catch (Exception error) when (IsStorageError(error)) { }
        session = new SyncSession(saved, api, pusher, cache, settings.WriteCache);
        session.Changed += UpdateSnapshot;
        Editor = new HeaterEditor((write, token) => api.HeaterAsync(saved, write, token), () => session?.Refresh());
        OnChanged(nameof(Editor));
        session.DocumentChanged += pathname =>
        {
            if (editorRequested && pathname == "status/data.json")
                Editor?.Refresh();
            if (pathname == "desktop/data.json")
                remote?.Refresh(debounce: true);
        };
        session.Subscribed += () =>
        {
            if (editorRequested)
                Editor?.Refresh();
            remote?.Refresh();
        };
        session.RealtimeInterrupted += () => remote?.CancelLocal("Shutdown canceled when live updates disconnected.");
        if (editorRequested)
            Editor.Refresh();
        session.Notify += alert =>
        {
            var enabled = alert.Kind switch
            {
                AlertKind.Expense => preferences.ExpenseAlerts,
                AlertKind.Heater => preferences.HeaterAlerts,
                AlertKind.Fasting => preferences.FastingAlerts,
                _ => preferences.DocumentAlerts,
            };
            if (enabled)
                Notify?.Invoke(alert);
        };
        session.Start(validated);
        remote?.Refresh();
        UpdateRemote();
        ConnectionChanged?.Invoke();
        UpdateSnapshot();
    }

    private void Disconnect()
    {
        try { settings.ClearConnection(); }
        catch (Exception error) when (IsStorageError(error))
        {
            ConnectionMessage = "Could not remove the connection from Windows Credential Manager.";
            return;
        }
        session?.Dispose();
        session = null;
        Recent.Clear();
        remote?.Dispose();
        remote = null;
        remoteError = "";
        PcName = Environment.MachineName;
        Editor?.Dispose();
        Editor = null;
        OnChanged(nameof(Editor));
        connection = null;
        ConnectionMessage = TryClearCache() ? "Disconnected." : "Disconnected. Could not remove the offline cache.";
        ConnectionChanged?.Invoke();
        UpdateSnapshot();
        UpdateRemote();
    }

    private bool TryClearCache()
    {
        try { settings.ClearCache(); return true; }
        catch (Exception error) when (IsStorageError(error)) { return false; }
    }

    public void OpenHeaterEditor()
    {
        if (!editorRequested)
        {
            editorRequested = true;
            Editor?.Refresh();
        }
    }

    private void Refresh()
    {
        session?.Refresh();
        remote?.Refresh();
        if (editorRequested)
            Editor?.Refresh();
    }

    public void PrepareForResume()
    {
        session?.PrepareForResume();
        remote?.Suspend();
    }

    public void Resume()
    {
        Tick(resumed: true);
        remote?.Resume();
        session?.Refresh();
        if (editorRequested)
            Editor?.Refresh();
    }

    public void Tick(bool resumed = false)
    {
        var now = DateTimeOffset.UtcNow;
        remote?.Tick(resumed);
        session?.Tick(now, resumed, preferences.FastingAlerts);
        RefreshClock(now);
    }

    private void RefreshClock(DateTimeOffset now)
    {
        var label = session?.Heater?.At(now).Label ?? "No schedule available";
        if (Heater != label)
        {
            Heater = label;
            StatusChanged?.Invoke();
        }
        var active = session?.Current?.Fasting?.Active;
        var elapsed = active is null || session is null ? (TimeSpan?)null : TimeSpan.FromSeconds(active.ElapsedSeconds(session.FastingNow));
        Fasting = elapsed is { } duration ? $"Fasting for {duration.Days}d {duration.Hours}h {duration.Minutes}m" : "";
    }

    private void UpdateSnapshot()
    {
        RefreshClock(DateTimeOffset.UtcNow);
        UpdateRecent();
        foreach (var name in new[] { nameof(IsConnected), nameof(SyncStatus), nameof(SyncError), nameof(CacheError), nameof(CalendarDate),
                     nameof(LastSync), nameof(LiveStatus), nameof(Spending), nameof(Transactions), nameof(Deposits),
                     nameof(Bills), nameof(Balance), nameof(BalanceTitle), nameof(SavingsBalance), nameof(SavingsDailyInterest),
                     nameof(SavingsMonthlyInterest), nameof(BillsNotice), nameof(ExpenseEmpty), nameof(TransactionEmpty),
                     nameof(SavingsEmpty), nameof(BillsEmpty), nameof(Activity), nameof(Salary), nameof(SteamGames),
                     nameof(ActivityEmpty), nameof(SalaryEmpty), nameof(SteamEmpty) })
            OnChanged(name);
        RefreshCommand.Update();
        DisconnectCommand.Update();
        StatusChanged?.Invoke();
    }

    private void UpdateRecent()
    {
        if (session is not { } active || connection is not { } saved)
            return;

        var categories = (active.Current?.Spend?.Categories ?? []).Where(category => category is not null).ToArray();
        var rows = active.Expenses.OrderByDescending(expense => expense.CreatedAt).Take(10).ToArray();
        var visibleIds = rows.Select(expense => expense.Id).ToHashSet(StringComparer.Ordinal);
        for (var index = Recent.Count - 1; index >= 0; index--)
        {
            if (!visibleIds.Contains(Recent[index].Id) && !Recent[index].HasPending)
                Recent.RemoveAt(index);
        }
        for (var index = 0; index < rows.Length; index++)
        {
            var expense = rows[index];
            var row = Recent.FirstOrDefault(item => item.Id == expense.Id)
                ?? new RecentExpenseRow(expense, active, (change, token) => api.SaveExpenseCategoryAsync(saved, change, token));
            row.Apply(expense, categories, expense.CreatedAt is { } date ? TimeZoneDate(date) : "", Money(expense.Amount));
            var oldIndex = Recent.IndexOf(row);
            if (oldIndex < 0)
                Recent.Insert(index, row);
            else if (oldIndex != index)
                Recent.Move(oldIndex, index);
        }
    }

    private void AttachPc(LifeConnection saved, (PcRegistration State, string Token) registration)
    {
        var (state, credential) = registration;
        remote = new RemoteShutdown(state, credential,
            (request, token) => api.DesktopAsync(saved, request, credential, token), settings.WritePc, ShutdownExecutor.Execute);
        remote.Changed += UpdateRemote;
        remote.CountdownStarted += () =>
        {
            PcCountdownStarted?.Invoke();
            Notify?.Invoke(new(AlertKind.Document, "Shutdown requested from Android",
                "Open Life Settings or use the tray to cancel the 30-second countdown."));
        };
        PcName = state.Name;
    }

    private async Task ConfigurePcAsync(bool enable)
    {
        if (connection is not { } saved || disposed)
            return;
        var name = PcName.Trim();
        if (enable && (name.Length == 0 || name.Length > 80))
        {
            remoteError = "Enter a PC name with up to 80 characters.";
            UpdateRemote();
            return;
        }
        remoteError = "";
        try
        {
            if (remote is null && enable)
                AttachPc(saved, settings.ReadPc(saved.Scope) ?? settings.CreatePc(saved.Scope, name));
            if (remote is { } current)
                await current.ConfigureAsync(name, enable);
        }
        catch (Exception error) when (IsStorageError(error))
        {
            remoteError = "Could not save this PC's remote shutdown settings.";
        }
        if (!disposed)
            UpdateRemote();
    }

    private void UpdateRemote()
    {
        OnChanged(nameof(RemoteStatus));
        OnChanged(nameof(PcCountdown));
        EnablePcCommand.Update();
        DisablePcCommand.Update();
        CancelPcCommand.Update();
        StatusChanged?.Invoke();
    }

    private void ImportSettings()
    {
        try
        {
            var imported = LocalSettings.ReadLegacySettings();
            var prior = imported.Preferences;
            var address = string.IsNullOrWhiteSpace(prior.Server)
                ? LifeConnection.DefaultServer : LifeConnection.Create(prior.Server, "validation").ToString();
            Server = address;
            ExpenseAlerts = prior.ExpenseAlerts ?? ExpenseAlerts;
            HeaterAlerts = prior.HeaterAlerts ?? HeaterAlerts;
            FastingAlerts = prior.FastingAlerts ?? FastingAlerts;
            DocumentAlerts = prior.ChangeAlerts ?? DocumentAlerts;
            StartWithWindows = prior.StartWithWindows;
            ShortcutText = imported.Shortcut ?? "";
            foreach (var item in new[] { nameof(ExpenseAlerts), nameof(HeaterAlerts), nameof(FastingAlerts),
                         nameof(DocumentAlerts), nameof(StartWithWindows) })
                OnChanged(item);
            ConnectionMessage = "Enter your mobile secret and validate the connection.";
            PreferencesMessage = "Imported Windows settings are ready to review. Turn off startup and quit the previous Life app before saving.";
        }
        catch (Exception error) when (IsStorageError(error)) { PreferencesMessage = error.Message; }
    }

    private void SavePreferences()
    {
        try
        {
            LocalSettings.SetStartup(StartWithWindows);
            var next = preferences with
            {
                ExpenseAlerts = ExpenseAlerts, HeaterAlerts = HeaterAlerts,
                FastingAlerts = FastingAlerts, DocumentAlerts = DocumentAlerts,
            };
            settings.SavePreferences(next);
            preferences = next;
            PreferencesMessage = "Windows preferences saved.";
        }
        catch (Exception error) when (IsStorageError(error)) { PreferencesMessage = error.Message; }
    }

    private void SaveShortcut()
    {
        var next = ShortcutText.Trim();
        try
        {
            shortcut.Register(next);
            try { settings.SavePreferences(preferences with { Shortcut = next }); }
            catch
            {
                if (preferences.Shortcut is { } previous)
                    shortcut.Register(previous);
                else
                    shortcut.Disable();
                throw;
            }
            preferences = preferences with { Shortcut = next };
            PreferencesMessage = $"Shortcut saved · {next}";
        }
        catch (Exception error) when (IsStorageError(error)) { PreferencesMessage = error.Message; }
    }

    private void DisableShortcut()
    {
        try
        {
            var next = preferences with { Shortcut = null };
            settings.SavePreferences(next);
            shortcut.Disable();
            preferences = next;
            ShortcutText = "";
            PreferencesMessage = "Shortcut disabled.";
        }
        catch (Exception error) when (IsStorageError(error)) { PreferencesMessage = error.Message; }
    }

    private string Money(decimal? value) => value is { } amount
        ? $"{amount:#,##0.##} {session?.Current?.Currency ?? "MNT"}" : "—";

    private string CategoryName(string? category) =>
        session?.Current?.Spend?.Categories?.FirstOrDefault(item => item is not null && item.Id == category)?.Label ?? category ?? "";

    private string Description(string? note, string? category) =>
        !string.IsNullOrWhiteSpace(note) ? note : category is null ? "Transaction" : CategoryName(category);

    private static string TimeZoneDate(DateTimeOffset date) =>
        TimeZoneInfo.ConvertTimeBySystemTimeZoneId(date, LifeConnection.TimeZone).ToString("MMM d, HH:mm");

    private static bool IsStorageError(Exception error) =>
        error is IOException or UnauthorizedAccessException or Win32Exception or ArgumentException or JsonException or SecurityException;

    private void OnChanged([CallerMemberName] string? name = null) => PropertyChanged?.Invoke(this, new(name));

    private void Set<T>(ref T field, T value, [CallerMemberName] string? name = null)
    {
        if (!EqualityComparer<T>.Default.Equals(field, value))
        {
            field = value;
            OnChanged(name);
        }
    }

    public void Dispose()
    {
        disposed = true;
        lifetime.Cancel();
        session?.Dispose();
        Editor?.Dispose();
        remote?.Dispose();
        api.Dispose();
        lifetime.Dispose();
    }
}
