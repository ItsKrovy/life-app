using System.Net.Http;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.CompilerServices;
using System.Security;
using System.Security.Cryptography;
using System.Text.Json;
using Life.Core;
using desktop_v2.Windows;

namespace desktop_v2.ViewModels;

internal sealed record TableRow(string Description, string Detail, string Amount, string Date);
internal sealed record BillSection(string Title, string Icon, BillRow[] Rows, string Note = "", string Empty = "");
internal sealed record SpendingCard(string Label, string Value);
internal sealed record SavingsAccountRow(SavingsAccount Account)
{
    public string Balance => LifeViewModel.SavingsMoney(Account.Balance);
    public bool CanTransfer => !SecuritySession.EncryptedOnly && !Account.Archived;
    public bool IsBuiltIn => Account.Id is SavingsAccount.RetirementId or SavingsAccount.EmergencyFundId;
    public string Detail => Account.Archived ? "Архивласан"
        : Account.Id == SavingsAccount.RetirementId ? "Нийлмэл хүүтэй хадгаламж"
        : Account.Id == SavingsAccount.EmergencyFundId
            ? Account.TargetAmount is { } reserveTarget
                ? $"Нөөцийн зорилго {LifeViewModel.SavingsMoney(reserveTarget)}"
                : "Гэнэтийн хэрэгцээнд зориулсан нөөц"
        : Account.TargetAmount is { } target
            ? $"Зорилт {LifeViewModel.SavingsMoney(target)}" + (Account.TargetDate is { } date ? $" · {date}" : "")
            : Account.TargetDate ?? "";
}

internal sealed partial class LifeViewModel : INotifyPropertyChanged, IDisposable
{
    private readonly LocalSettings settings;
    private readonly GlobalShortcut shortcut;
    private readonly LifeApi api = new();
    private readonly Pusher pusher = new();
    private readonly SecuritySession? security = SecuritySession.FromBuild();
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
    private bool retrySecurity = true;
    private long lastSecurityAttempt;
    private long lastExpiredRefresh;
    private bool savedStartup;
    private string savedServer = LifeConnection.DefaultServer;
    private string savedPcName = Environment.MachineName;
    private string connectionMessage = "";
    private string preferencesMessage = "";
    private string heater = "Хуваарь байхгүй";
    private string fasting = "";
    private string shortcutText = "";
    private string server = LifeConnection.DefaultServer;
    private DateTimeOffset? nextSteamPriceChange;

    public LifeViewModel(LocalSettings settings, GlobalShortcut shortcut)
    {
        this.settings = settings;
        this.shortcut = shortcut;
        if (PrivateWorkspace && security is not null) security.ShadowChanged += RefreshDashboard;
        RefreshCommand = new ActionCommand(Refresh, () => IsConnected || CanOpenVault);
        DisconnectCommand = new ActionCommand(Disconnect, () => (IsConnected || SecurityV2) && !Connecting);
        SavePreferencesCommand = new ActionCommand(SavePreferences);
        SaveShortcutCommand = new ActionCommand(SaveShortcut);
        DisableShortcutCommand = new ActionCommand(DisableShortcut);
        ImportSettingsCommand = new ActionCommand(ImportSettings);
        EnablePcCommand = new ActionCommand(() => _ = ConfigurePcAsync(true), () => IsConnected && remote?.SettingUp != true);
        DisablePcCommand = new ActionCommand(() => _ = ConfigurePcAsync(false), () => remote is { SettingUp: false });
        CancelPcCommand = new ActionCommand(() => remote?.CancelLocal("Энэ компьютерийг унтраахыг цуцаллаа."), () => remote?.HasCountdown == true);
        TestNotificationCommand = new ActionCommand(() => Notify?.Invoke(new(AlertKind.Document,
            "Life-ийн туршилтын мэдэгдэл", "Windows-ийн мэдэгдэл ажиллаж байна.")));
    }

    public ActionCommand RefreshCommand { get; }
    public ActionCommand DisconnectCommand { get; }
    public bool SecurityV2 => security is not null;
    public bool LegacyConnection => security is null;
    public ActionCommand SavePreferencesCommand { get; }
    public ActionCommand SaveShortcutCommand { get; }
    public ActionCommand DisableShortcutCommand { get; }
    public ActionCommand EnablePcCommand { get; }
    public ActionCommand DisablePcCommand { get; }
    public ActionCommand CancelPcCommand { get; }
    public string PcName { get => pcName; set => Set(ref pcName, value); }
    public string RemoteStatus => remoteError.Length != 0 ? remoteError : remote?.Status ?? "Алсаас унтраах тохиргоо идэвхгүй.";
    public bool PcCountdown => remote?.HasCountdown == true;

    public ActionCommand ImportSettingsCommand { get; }
    public bool HasLegacySettings => LocalSettings.HasLegacySettings;
    public ActionCommand TestNotificationCommand { get; }

    public event PropertyChangedEventHandler? PropertyChanged;
    public event Action<Alert>? Notify;
    public event Action? StatusChanged;
    public event Action? ConnectionChanged;
    public event Action? PcCountdownStarted;
    public event Action<string?>? ReleaseAvailable;

    public bool HasOpenEdits => Connecting || remote is { SettingUp: true } || PcCountdown ||
        Editor is { HasOpenEdits: true } || Transactions.Any(row => row.HasPending) ||
        Server.Trim() != savedServer ||
        PcName.Trim() != savedPcName || StartWithWindows != savedStartup ||
        ExpenseAlerts != preferences.ExpenseAlerts || HeaterAlerts != preferences.HeaterAlerts ||
        FastingAlerts != preferences.FastingAlerts || DocumentAlerts != preferences.DocumentAlerts ||
        ShortcutText.Trim() != (preferences.Shortcut ?? "");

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

    public string SyncStatus => PrivateWorkspace && encryptedDevice.HasValue
        ? !PrivateOpen ? "Сан түгжээтэй байна" : refreshingPrivate ? "Шинэчилж байна…" : "Шифрлэсэн бүртгэл"
        : session switch
    {
        null => "Холболтгүй",
        { IsRefreshing: true, Current: null } => "Тоймыг ачаалж байна…",
        { IsFromDisk: true, IsRefreshing: true } => "Түр хадгалсан тоймыг харуулж байна · Шинэчилж байна…",
        { IsRefreshing: true } => "Тоймыг шинэчилж байна…",
        { State: SyncState.Ready } => "Шинэчлэгдсэн",
        { State: SyncState.Stale } => "Хамгийн сүүлд синк хийсэн мэдээлэл",
        { State: SyncState.Unauthorized } => "Холбох эрхгүй байна",
        { State: SyncState.Failed } => "Тойм ачаалж чадсангүй",
        _ => "Тоймыг ачаалж байна…",
    };

    public string SyncError => PrivateWorkspace ? privateError : session?.Error ?? "";
    public string CacheError => session?.CacheError ?? workspaceCacheError;
    public string CalendarDate => DisplaySnapshot?.CalendarDate?.ToString("yyyy.MM.dd, dddd", Mongolian) ?? "";
    public string LastSync => (privateDashboard?.GeneratedAt ?? session?.LastSync) is { } time ? $"Сүүлд синк хийсэн {time.ToLocalTime():g}" : "Эхний синкийг хүлээж байна";
    public string LiveStatus => session?.Live switch
    {
        RealtimeState.Subscribed => "Шууд шинэчлэлт идэвхтэй",
        RealtimeState.Connecting => "Шууд шинэчлэлтэд холбогдож байна…",
        RealtimeState.Reconnecting => "Шууд шинэчлэлтэд дахин холбогдож байна…",
        _ => "Шууд шинэчлэлт боломжгүй",
    };

    public SpendingCard[] Spending =>
    [
        new(BalanceTitle, Balance),
        new("Өнөөдөр", Money(DisplaySnapshot?.Spend?.TodayTotal)),
        new("Энэ долоо хоног", Money(DisplaySnapshot?.Spend?.WeekTotal)),
    ];

    public string BalanceTitle => DisplaySnapshot?.Spend?.HasBankBalance == true ? "Банкны мэдээлсэн үлдэгдэл" : "Тооцоолсон үлдэгдэл";
    public string Balance => Money(DisplaySnapshot?.Spend?.DisplayBalance);
    public string BalanceObserved => DisplaySnapshot?.Spend?.BalanceComparison?.CurrentObservedOn is { Length: > 0 } date
        ? $"Бүртгэсэн огноо · {date}" : "";
    private Savings? CurrentSavings => DisplaySnapshot?.Savings;
    public bool HasSavings => CurrentSavings?.Balance is not null;
    public SavingsPlan? CurrentSavingsPlan => CurrentSavings?.Goals?.CurrentPlan;
    public string SavingsBalance => SavingsMoney(CurrentSavings is { Balance: { } balance } ? balance +
        AllGoalAccounts.Sum(account => account.Balance) : null);
    public string SavingsDailyInterest => SavingsMoney(CurrentSavings?.DailyInterest);
    public string SavingsMonthlyInterest => SavingsMoney(CurrentSavings?.MonthlyNetInterest);
    private IEnumerable<SavingsAccount> AllGoalAccounts => (CurrentSavings?.Goals?.Accounts ?? [])
        .Concat(CurrentSavings?.Goals?.ArchivedAccounts ?? []).Where(account => account is not null);
    public SavingsAccountRow[] SavingsAccounts => CurrentSavings is { Balance: { } balance } savings
        ? [
            new(new(SavingsAccount.RetirementId, savings.Goals?.RetirementName ?? "Тэтгэврийн хадгаламж", balance, null, null)),
            ..AllGoalAccounts.Select(account => new SavingsAccountRow(account)),
        ] : [];
    public string BillsNotice => DisplaySnapshot?.Bills?.UnavailableBillIds is { Length: > 0 } items
        ? $"{items.Length} төлбөрийн валютын ханш алга." : "";

    public TableRow[] Recent => (privateDashboard?.Spend?.Expenses ?? session?.Expenses ?? []).OrderByDescending(expense => expense.CreatedAt).Take(10)
        .Select(expense =>
        {
            var category = CategoryName(expense.Category);
            var note = expense.Note?.Trim() ?? "";
            return new TableRow(string.Equals(note, category, StringComparison.OrdinalIgnoreCase) ? "" : note,
                category, Money(expense.Amount), expense.CreatedAt is { } date ? TimeZoneDate(date) : "");
        }).ToArray();
    public TransactionRow[] Transactions { get; private set; } = [];
    public BillEditing? BillEditor => DisplaySnapshot?.Bills?.Editing;
    public bool CanAddBill => BillEditor is not null;
    private DateOnly billDate = GetBillDate(DateTimeOffset.UtcNow);
    private DateOnly? BillCycleEnd => DisplaySnapshot?.Spend?.Survival?.BillCycleEnd;
    public string BillCycleSummary => BillCycleEnd is { } end ? $"Мөчлөгийн сүүлийн өдөр · {end:yyyy-MM-dd}" : "";

    public BillRow[] Bills
    {
        get
        {
            var snapshot = DisplaySnapshot?.Bills;
            var upcoming = (snapshot?.Items ?? []).Where(row => row is not null);
            var cycleEnd = BillCycleEnd;
            var hourly = (snapshot?.HourlyForecasts ?? []).Where(row => row is not null).Select(row =>
                new BillRow(row.Name, $"Hourly · Дараагийн төлбөрийн хугацаа · {TimeZoneDate(row.EstimatedAt)}",
                    FormatMoney(row.Amount, row.Currency), row.NextDue, cycleEnd));
            if (BillEditor is not { } editor)
                return upcoming.Select(row => new BillRow(row.Name, BillFrequency(row.Frequency), Money(row.Amount), row.NextDue, cycleEnd, Schedule: row, Today: billDate))
                    .Concat(hourly).OrderBy(row => row.Date, StringComparer.Ordinal)
                    .ToArray();

            var byId = upcoming.ToLookup(row => row.Id);
            return editor.Items.Select(bill =>
            {
                var fields = bill.Fields;
                var scheduled = byId[bill.Id].FirstOrDefault();
                var amount = scheduled is not null ? SavingsMoney(scheduled.Amount) : FormatMoney(fields.Amount, fields.Currency);
                return new BillRow(fields.Name, BillFrequency(fields.Frequency), amount,
                    bill.PaymentDue ?? scheduled?.NextDue ?? fields.NextDue.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    cycleEnd, bill, Schedule: scheduled, Today: billDate);
            }).Concat(hourly).OrderBy(row => row.Date, StringComparer.Ordinal).ToArray();
        }
    }

    public BillSection[] BillSections
    {
        get
        {
            var bills = Bills;
            if (bills.Length == 0) return [];
            var current = bills.Where(row => !row.IsPaused && !row.IsNextCycle).ToArray();
            var upcoming = bills.Where(row => row.IsNextCycle).ToArray();
            var paused = bills.Where(row => row.IsPaused).ToArray();
            var sections = new List<BillSection>();
            if (BillCycleEnd is not null)
            {
                var title = DisplaySnapshot?.Spend?.Survival?.Status == "awaiting_balance" ? "Өмнөх мөчлөг" : "Энэ мөчлөг";
                sections.Add(new(title, "\uE787", current, Empty: "Энэ хэсэгт төлөх төлбөр алга."));
            }
            else if (current.Length > 0)
                sections.Add(new("Хуваарь", "\uE787", current));
            if (upcoming.Length > 0)
                sections.Add(new("Дараагийн мөчлөг", "\uE72E", upcoming, "Мөчлөг эхлэхэд төлсөнд тооцох боломжтой."));
            if (paused.Length > 0)
                sections.Add(new("Түр зогсоосон", "\uE769", paused));
            return sections.ToArray();
        }
    }

    public bool CanStartBillPayment(EditableBill bill) => Bills.Any(row => row.CanRecordPayment &&
        row.Editable is { } current && current.Id == bill.Id && current.PaymentDue == bill.PaymentDue);

    private static string BillFrequency(string? frequency) => frequency switch
    {
        "monthly" => "Сар бүр",
        "yearly" => "Жил бүр",
        _ => frequency ?? "",
    };

    public async Task SaveBillAsync(BillChange change)
    {
        if (connection is not { } saved || session is not { } active || BillEditor is null)
            throw new LifeApiException("Төлбөрийг одоогоор засах боломжгүй. Холболтоо шинэчилнэ үү.", rejected: true);
        await api.SaveBillAsync(saved, change, active.Cancellation);
        active.Refresh();
    }

    public async Task SaveExpenseBillPaymentAsync(ExpenseBillPayment payment)
    {
        if (connection is not { } saved || session is not { } active)
            throw new LifeApiException("Холболтоо шинэчлээд дахин оролдоно уу.", rejected: true);
        if (BillRow.ParseDueDate(payment.DueDate) > BillCycleEnd)
            throw new LifeApiException("Дараагийн мөчлөг эхлэхэд энэ төлбөрийг төлсөнд тооцох боломжтой.", rejected: true);
        try
        {
            await api.SaveExpenseBillPaymentAsync(saved, payment, active.Cancellation);
        }
        finally
        {
            active.Refresh();
        }
    }

    public TableRow[] Activity => (DisplaySnapshot?.ActionLog?.Entries ?? []).Where(row => row is not null)
        .Select(row => new TableRow(row.Title, row.Detail ?? row.Source ?? "", "", row.At is { } at ? TimeZoneDate(at) : "")).ToArray();
    public TableRow[] Salary => (DisplaySnapshot?.SalaryLogs?.Entries ?? []).Where(row => row is not null)
        .OrderByDescending(row => row.Month)
        .Select(row => new TableRow($"Нийт {row.GrossUsd:#,##0.00} USD",
            row.ReceivedMnt is null ? "Тооцоолол" : "Хүлээн авсан",
            Money(row.ReceivedMnt ?? row.EstimatedMnt), row.Month)).ToArray();

    public SteamRow[] SteamGames { get; private set; } = [];
    public bool CanEditSteam => DisplaySnapshot?.SteamWishlist?.CanEdit == true;
    public bool CanManageSteamOnWeb => !CanEditSteam && connection is not null && SteamGames.Length > 0;

    private void UpdateSteamGames(DateTimeOffset now)
    {
        var wishlist = DisplaySnapshot?.SteamWishlist;
        var games = (wishlist?.Items ?? []).Where(game => game is not null)
            .Select(game => SteamRow.From(game, wishlist?.UsdToMntRate, now)).ToArray();
        nextSteamPriceChange = games.Min(row => row.Sale?.EndsAt);
        if (SteamGames.SequenceEqual(games))
            return;
        SteamGames = games;
        OnChanged(nameof(SteamGames));
    }

    public async Task SaveSteamWishAsync(SteamWishChange change)
    {
        if (connection is not { } saved || session is not { } active || !CanEditSteam)
            throw new LifeApiException("Хүсэлтийн жагсаалтыг түр засах боломжгүй байна.", rejected: true);
        try { await api.SaveSteamWishAsync(saved, change, active.Cancellation); }
        catch (LifeApiException error) when (error.Conflict)
        {
            active.Refresh();
            throw;
        }
        active.Refresh();
    }

    private string browserError = "";
    public string BrowserError { get => browserError; private set => Set(ref browserError, value); }

    public void OpenSteam(uint? appId)
    {
        if (appId is > 0)
            OpenBrowser(new Uri($"https://store.steampowered.com/app/{appId}/"));
    }

    public void ManageSteamOnWeb()
    {
        if (connection is { } saved)
            OpenBrowser(new Uri(saved.Server, "/spend/wishlist"));
    }

    public void OpenElectricityOnWeb()
    {
        if (connection is { } saved)
            OpenBrowser(new Uri(saved.Server, "/electricity#electricity-reading"));
    }

    private void OpenBrowser(Uri address)
    {
        try
        {
            Process.Start(new ProcessStartInfo(address.AbsoluteUri) { UseShellExecute = true });
            BrowserError = "";
        }
        catch (Win32Exception) { BrowserError = "Хөтөч нээж чадсангүй."; }
    }

    public string ExpenseEmpty => DisplaySnapshot?.Spend is not null ? "Сүүлийн зарлага алга." : EmptyMessage;
    public string TransactionEmpty => DisplaySnapshot?.Spend is not null ? "Гүйлгээ алга." : EmptyMessage;
    public string SavingsEmpty => HasWorkspaceSnapshot ? "Хадгаламжаа вэбээр тохируулна уу." : EmptyMessage;
    public string ActivityEmpty => HasWorkspaceSnapshot ? "Үйлдэл бүртгэгдээгүй байна." : EmptyMessage;
    public string SalaryEmpty => HasWorkspaceSnapshot ? "Цалингийн бүртгэл алга." : EmptyMessage;
    public string SteamEmpty => DisplaySnapshot switch
    {
        { SteamWishlist: not null } => "Хүсэлтийн жагсаалт хоосон байна.",
        not null => "Хүсэлтийн жагсаалтыг ачаалж чадсангүй.",
        _ => EmptyMessage,
    };
    public string BillsEmpty => HasWorkspaceSnapshot ? "Бүртгэсэн төлбөр алга." : EmptyMessage;
    private bool HasWorkspaceSnapshot => PrivateOpen || session is { Current: not null, IsFromDisk: false };
    private string EmptyMessage => PrivateWorkspace && encryptedDevice.HasValue ? "«Сангаа нээх» товчийг дарж мэдээллээ харна уу."
        : session?.IsFromDisk == true ? "Энэ хэсгийг харахын тулд мэдээллээ шинэчилнэ үү."
        : IsConnected ? "Мэдээлэл хүлээж байна." : "Тохиргооноос Life серверт холбогдоно уу.";

    public void Initialize()
    {
        try { preferences = settings.ReadPreferences(); }
        catch (Exception error) when (IsStorageError(error)) { PreferencesMessage = "Windows-ийн хадгалсан тохиргоог уншиж чадсангүй."; }
        ExpenseAlerts = preferences.ExpenseAlerts;
        HeaterAlerts = preferences.HeaterAlerts;
        FastingAlerts = preferences.FastingAlerts;
        DocumentAlerts = preferences.DocumentAlerts;
        ShortcutText = preferences.Shortcut ?? "";
        OnChanged(nameof(Appearance));
        try
        {
            StartWithWindows = savedStartup = LocalSettings.InitializeStartup();
            if (preferences.Shortcut is { Length: > 0 } hotkey)
                shortcut.Register(hotkey);
        }
        catch (Exception error) when (IsStorageError(error)) { PreferencesMessage = error.Message; }
        foreach (var property in new[] { nameof(ExpenseAlerts), nameof(HeaterAlerts), nameof(FastingAlerts),
                     nameof(DocumentAlerts), nameof(StartWithWindows) })
            OnChanged(property);

        try
        {
            if (security is not null)
            {
                _ = ResumeSecurityAsync();
                return;
            }
            if (settings.ReadConnection() is { } saved)
            {
                Server = savedServer = saved.ToString();
                OpenSession(saved);
            }
        }
        catch (Exception error) when (IsStorageError(error))
        {
            ConnectionMessage = "Хадгалсан холболтыг нээж чадсангүй. Серверийн хаяг болон нууц түлхүүрээ дахин оруулна уу.";
        }
    }

    public async Task<bool> ConnectAsync(string enteredSecret)
    {
        if (SecurityV2 || Connecting || disposed)
            return false;
        Connecting = true;
        ConnectionMessage = "Холболтыг шалгаж байна…";
        try
        {
            var serverInput = Server;
            var reusable = connection is not null && string.IsNullOrWhiteSpace(enteredSecret);
            var next = LifeConnection.Create(serverInput, reusable ? connection!.Secret : enteredSecret);
            if (reusable && next.Server != connection!.Server)
                throw new ArgumentException("Өөр серверт холбогдохын тулд гар утасны нууц түлхүүрийг оруулна уу.");
            if (connection is { } previous && previous.Server == next.Server && previous.Secret == next.Secret)
                next = next with { Scope = previous.Scope };

            var snapshot = await api.SnapshotAsync(next, lifetime.Token);
            if (disposed)
                return false;
            settings.SaveConnection(next);
            if (next.Scope != connection?.Scope)
                TryClearCache();
            Server = savedServer = next.ToString();
            OpenSession(next, snapshot);
            ConnectionMessage = "Холболтыг хадгаллаа.";
            return true;
        }
        catch (OperationCanceledException) when (disposed) { return false; }
        catch (Exception error) when (IsStorageError(error)
            || error is LifeApiException or HttpRequestException or OperationCanceledException)
        {
            ConnectionMessage = error is HttpRequestException or OperationCanceledException
                ? "Life серверт холбогдож чадсангүй." : error.Message;
            return false;
        }
        finally { Connecting = false; }
    }

    private Guid? encryptedDevice;
    private CancellationTokenSource? encryptedSocket;
    public bool VaultAvailable => security is not null && SecuritySession.SupportsVault;
    public bool CanOpenVault => VaultAvailable && (IsConnected || encryptedDevice.HasValue);
    internal SecuritySession? VaultSession => CanOpenVault ? security : null;
    internal Guid? LocalDevice => encryptedDevice ?? connection?.Scope;
    public string DeviceIdentity => LocalDevice is { } id
        ? $"Энэ компьютер  ·  Windows  ·  {IssuerDevice.ShortId(id)}"
        : "Бүртгэлтэй төхөөрөмжүүдээ харах, хандах эрхийг нь цуцлах";
    internal IssuerClient? OpenDeviceManagement() => security?.OpenManagement();

    public void OpenSecurityPortal()
    {
        if (security is not null)
            Process.Start(new ProcessStartInfo(security.Portal.AbsoluteUri) { UseShellExecute = true });
    }

    public Task<bool> ConnectSecurityAsync(string password, string secretKey, string deviceCode) =>
        OpenSecurityAsync(token => security!.SignIn(password, secretKey, deviceCode, token));

    private async Task ResumeSecurityAsync()
    {
        if (security is null || Connecting || disposed) return;
        lastSecurityAttempt = Stopwatch.GetTimestamp();
        try
        {
            retrySecurity = security.HasRefresh;
            if (retrySecurity) await OpenSecurityAsync(security.Reconnect, restoring: true);
        }
        catch (Exception error) when (IsStorageError(error) || error is CryptographicException)
        {
            ConnectionMessage = "Windows хадгалсан сессийг уншиж чадсангүй.";
        }
    }

    private async Task<bool> OpenSecurityAsync(Func<CancellationToken, Task<LifeConnection>> connect, bool restoring = false)
    {
        if (security is null || Connecting || disposed)
            return false;
        Connecting = true;
        ConnectionMessage = restoring ? "Хадгалсан сессийг сэргээж байна…" : "Бүртгэлийг баталгаажуулж байна…";
        try
        {
            if (SecuritySession.EncryptedOnly) CloseEncrypted();
            var next = await connect(lifetime.Token);
            if (SecuritySession.EncryptedOnly)
            {
                var config = await security.EncryptedState(lifetime.Token);
                if (disposed) return false;
                retrySecurity = false;
                encryptedDevice = next.Scope;
                RefreshCommand.Update();
                OnChanged(nameof(SyncStatus));
                OnChanged(nameof(CanOpenVault));
                OnChanged(nameof(DeviceIdentity));
                ConnectionMessage = "Холбогдлоо. Санхүүгийн бүртгэлээ харахын тулд «Сангаа нээх» товчийг дарна уу.";
                if (config?.Channel == "presence-life-documents" && config.SocketUri() is { } socket)
                {
                    encryptedSocket = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
                    _ = WatchEncrypted(next, socket, config.Channel, encryptedSocket.Token);
                }
                await RestoreDashboard();
                return true;
            }
            retrySecurity = true;
            var snapshot = await api.SnapshotAsync(next, lifetime.Token);
            if (disposed) return false;
            Server = savedServer = next.ToString();
            OpenSession(next, snapshot);
            ConnectionMessage = "Холболт баталгаажлаа.";
            return true;
        }
        catch (OperationCanceledException) when (disposed) { return false; }
        catch (Exception error) when (IsStorageError(error) || error is LifeApiException or HttpRequestException
            or OperationCanceledException or CryptographicException or FormatException or InvalidDataException
            or DllNotFoundException or EntryPointNotFoundException or System.Text.Json.JsonException)
        {
            // Sign-in can persist the grant before device enrollment or snapshot confirmation fails.
            if (session is null)
            {
                try { retrySecurity = security.HasRefresh; }
                catch (Exception readError) when (IsStorageError(readError) || readError is CryptographicException)
                {
                    retrySecurity = true;
                }
            }
            ConnectionMessage = session is null && retrySecurity
                ? "Сессийг түр сэргээж чадсангүй. Life автоматаар дахин оролдоно."
                : "Life бүртгэлээр нэвтэрч чадсангүй. Холболт, нууц үг, түлхүүр болон төхөөрөмжийн кодоо шалгана уу.";
            return false;
        }
        finally { Connecting = false; }
    }

    private void OpenSession(LifeConnection saved, Snapshot? validated = null)
    {
        session?.Dispose();
        Transactions = [];
        OnChanged(nameof(Transactions));
        OnChanged(nameof(RecentTransactions));
        OnChanged(nameof(HasLedgerRows));
        Editor?.Dispose();
        remote?.Dispose();
        remote = null;
        remoteError = "";
        PcName = savedPcName = Environment.MachineName;
        connection = saved;
        LoadPendingExpense(saved.Scope);
        try
        {
            if (settings.ReadPc(saved.Scope) is { } prior)
                AttachPc(saved, prior);
        }
        catch (Exception error) when (IsStorageError(error))
        {
            remoteError = "Компьютерийг алсаас унтраах бүртгэлийг уншиж чадсангүй.";
        }
        BackgroundCache? cache = null;
        try { cache = settings.ReadCache(); }
        catch (Exception error) when (IsStorageError(error)) { }
        session = new SyncSession(saved, api, pusher, cache, settings.WriteCache);
        session.Changed += UpdateSnapshot;
        session.SnapshotConfirmed += StoreWorkspaceCache;
        Editor = new HeaterEditor((write, token) => api.HeaterAsync(saved, write, token), () => session?.Refresh());
        OnChanged(nameof(Editor));
        session.DocumentChanged += pathname =>
        {
            if (pathname == "vault/shadow.json") security?.RefreshShadow();
            if (editorRequested && pathname == "status/data.json")
                Editor?.Refresh();
            if (pathname == "desktop/data.json")
                remote?.Refresh(debounce: true);
        };
        session.Subscribed += () =>
        {
            security?.RefreshShadow();
            if (editorRequested)
                Editor?.Refresh();
            remote?.Refresh();
        };
        session.ReleaseAvailable += version => ReleaseAvailable?.Invoke(version);
        session.RealtimeInterrupted += () => remote?.CancelLocal("Шууд холболт тасарсан тул унтраахыг цуцаллаа.");
        if (editorRequested)
            Editor.Refresh();
        session.Notify += alert =>
        {
            var enabled = alert.Kind switch
            {
                AlertKind.Expense => preferences.ExpenseAlerts,
                AlertKind.Heater => preferences.HeaterAlerts,
                AlertKind.Fasting => preferences.FastingAlerts,
                AlertKind.Electricity => true,
                _ => preferences.DocumentAlerts,
            };
            if (enabled)
                Notify?.Invoke(alert);
        };
        session.Start(validated, validated is null ? ReadWorkspaceCache(saved.Scope) : null);
        remote?.Refresh();
        UpdateRemote();
        ConnectionChanged?.Invoke();
        UpdateSnapshot();
    }

    private void Disconnect()
    {
        if (security is not null)
        {
            _ = DisconnectSecurityAsync(security);
            return;
        }
        try { settings.ClearConnection(); }
        catch (Exception error) when (IsStorageError(error))
        {
            ConnectionMessage = "Windows Credential Manager-ээс холболтыг устгаж чадсангүй.";
            return;
        }
        CloseConnection();
        ConnectionMessage = TryClearCache() ? "Холболтыг салгалаа." : "Холболтыг салгалаа. Түр хадгалсан өгөгдлийг устгаж чадсангүй.";
    }

    private async Task DisconnectSecurityAsync(SecuritySession active)
    {
        Connecting = true;
        retrySecurity = false;
        CloseConnection();
        try
        {
            await active.SignOut(lifetime.Token);
            ConnectionMessage = "Life бүртгэлээс гарлаа.";
        }
        catch (OperationCanceledException) when (disposed) { }
        catch (Exception error) when (IsStorageError(error) || error is LifeApiException or HttpRequestException or OperationCanceledException)
        {
            ConnectionMessage = "Сессийг хааж чадсангүй. Холболтоо сэргээгээд дахин гарна уу.";
        }
        finally { Connecting = false; }
    }

    // No legacy SyncSession, snapshot, cache, editor or remote-control worker
    // is started for an encrypted connection.
    private async Task WatchEncrypted(LifeConnection owner, Uri socket, string channel, CancellationToken token)
    {
        var operations = new IdHistory(1000);
        try
        {
            await pusher.RunAsync(socket, channel,
                (requested, id, deadline) => api.AuthorizeRealtimeAsync(owner, requested, id, deadline),
                message =>
                {
                    if (token.IsCancellationRequested) return;
                    message.ForwardRelease(ReleaseAvailable);
                    if (message.State == RealtimeState.Subscribed ||
                        message.Document is { Pathname: "vault/shadow.json" } change && operations.Add(change.OperationId))
                        security?.RefreshShadow();
                }, token);
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
    }

    private void CloseEncrypted()
    {
        LockDashboard();
        encryptedSocket?.Cancel();
        encryptedSocket?.Dispose();
        encryptedSocket = null;
        encryptedDevice = null;
        OnChanged(nameof(CanOpenVault));
        OnChanged(nameof(DeviceIdentity));
    }

    private void CloseConnection()
    {
        CloseEncrypted();
        session?.Dispose();
        session = null;
        Transactions = [];
        OnChanged(nameof(Transactions));
        OnChanged(nameof(RecentTransactions));
        OnChanged(nameof(HasLedgerRows));
        remote?.Dispose();
        remote = null;
        remoteError = "";
        PcName = savedPcName = Environment.MachineName;
        Editor?.Dispose();
        Editor = null;
        OnChanged(nameof(Editor));
        connection = null;
        pendingExpense = null;
        expenseJournalError = "";
        workspaceCacheError = "";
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
        if (PrivateWorkspace) { if (PrivateOpen) RefreshDashboard(); else _ = RestoreDashboard(); return; }
        session?.Refresh();
        remote?.Refresh();
        if (editorRequested)
            Editor?.Refresh();
    }

    public void PrepareForResume()
    {
        LockDashboard();
        security?.Vault.Lock();
        session?.PrepareForResume();
        remote?.Suspend();
    }

    public void Resume()
    {
        if (security is not null && session is null && retrySecurity) _ = ResumeSecurityAsync();
        Tick(resumed: true);
        if (PrivateOpen) RefreshDashboard(); else _ = RestoreDashboard();
        remote?.Resume();
        session?.Refresh();
        if (editorRequested)
            Editor?.Refresh();
    }

    public void NetworkAvailable()
    {
        if (security is not null && session is null && retrySecurity) _ = ResumeSecurityAsync();
        else Refresh();
    }

    public void Tick(bool resumed = false)
    {
        if (security is not null && session is null && retrySecurity && Stopwatch.GetElapsedTime(lastSecurityAttempt) >= TimeSpan.FromSeconds(30))
            _ = ResumeSecurityAsync();
        if (security?.AccessExpired == true && session is { IsRefreshing: false } &&
            Stopwatch.GetElapsedTime(lastExpiredRefresh) >= TimeSpan.FromSeconds(30))
        {
            lastExpiredRefresh = Stopwatch.GetTimestamp();
            session.Refresh();
        }
        if (PrivateOpen && security?.Vault.Unlocked != true)
        {
            LockDashboard();
            if (security?.AccessExpired == false && !Connecting) _ = RestoreDashboard();
        }
        if (encryptedDevice.HasValue && security?.AccessExpired == true && !Connecting)
            _ = ResumeSecurityAsync();
        var now = DateTimeOffset.UtcNow;
        remote?.Tick(resumed);
        session?.Tick(now, resumed, preferences.FastingAlerts);
        RefreshClock(now);
        RefreshLoanCalendar(now);
        if (nextSteamPriceChange is { } expires && expires <= now)
            UpdateSteamGames(now);
    }

    private void RefreshClock(DateTimeOffset now)
    {
        var today = GetBillDate(now);
        if (billDate != today)
        {
            billDate = today;
            OnChanged(nameof(BillSections));
        }
        var label = (privateDashboard?.Heater ?? session?.Heater)?.At(now).Label ?? "Хуваарь байхгүй";
        if (Heater != label)
        {
            Heater = label;
            StatusChanged?.Invoke();
        }
        var active = DisplaySnapshot?.Fasting?.Active;
        var elapsed = active is null ? (TimeSpan?)null : TimeSpan.FromSeconds(active.ElapsedSeconds(session?.FastingNow ?? now));
        Fasting = elapsed is { } duration ? $"Мацаг барьсан хугацаа · {duration.Days} өдөр {duration.Hours} цаг {duration.Minutes} минут" : "";
    }

    private void UpdateSnapshot()
    {
        if (security is not null && session is { State: SyncState.Unauthorized or SyncState.Failed })
        {
            security.Vault.Lock();
            remote?.Suspend();
        }
        RefreshClock(DateTimeOffset.UtcNow);
        UpdateTransactions();
        UpdateSteamGames(DateTimeOffset.UtcNow);
        foreach (var name in new[] { nameof(PrivateAction), nameof(PrivateOpen), nameof(IsConnected), nameof(CanOpenVault), nameof(DeviceIdentity), nameof(SyncStatus), nameof(SyncError), nameof(CacheError), nameof(CalendarDate),
                     nameof(LastSync), nameof(LiveStatus), nameof(Spending), nameof(Recent), nameof(SavingsAccounts), nameof(HasSavings),
                     nameof(Loans), nameof(LoanMetrics), nameof(LoanHeadline), nameof(CanManageLoans), nameof(HasOpenLoans),
                     nameof(LoanBudget), nameof(TotalLoanBalance),
                     nameof(BalanceObserved), nameof(TodayTotal), nameof(DailySurvival), nameof(CycleDaysLeft), nameof(CycleProgress),
                     nameof(NextBills), nameof(RecentActivity),
                     nameof(ExpenseCaptureStatus), nameof(ExpenseCaptureLabel), nameof(CanOpenExpenseCapture), nameof(LedgerCacheNotice),
                     nameof(BillSections), nameof(BillCycleSummary), nameof(CanAddBill), nameof(Balance), nameof(BalanceTitle), nameof(SavingsBalance), nameof(SavingsDailyInterest),
                     nameof(SavingsMonthlyInterest), nameof(BillsNotice), nameof(ExpenseEmpty), nameof(TransactionEmpty),
                     nameof(SavingsEmpty), nameof(BillsEmpty), nameof(Activity), nameof(Salary), nameof(CanEditSteam),
                     nameof(ActivityEmpty), nameof(SalaryEmpty), nameof(SteamEmpty), nameof(CanManageSteamOnWeb) })
            OnChanged(name);
        RefreshCommand.Update();
        DisconnectCommand.Update();
        StatusChanged?.Invoke();
    }

    private void UpdateTransactions()
    {
        var next = new List<TransactionRow>();
        if (DisplaySnapshot?.Spend is { } spend)
        {
            var previous = Transactions.ToLookup(row => (row.Id, row.BankOnly));
            var editable = (spend.Expenses ?? []).Where(expense => expense is not null && expense.CategoryEditable)
                .ToLookup(expense => expense.Id, StringComparer.Ordinal);
            var categories = (spend.Categories ?? []).Where(category => category is not null).ToArray();
            var billNames = (BillEditor?.Items ?? []).ToLookup(bill => bill.Id);
            foreach (var transaction in spend.Transactions ?? [])
            {
                if (transaction is null) continue;
                var bankOnly = transaction.BankOnly;
                var isCredit = transaction.Bank?.Direction == "income";
                var canEdit = !isCredit && (transaction.CategoryEditable ?? (!bankOnly && editable.Contains(transaction.Id)));
                var expense = new Expense(transaction.Id, transaction.Amount, transaction.Note, transaction.Category, transaction.CreatedAt, canEdit);
                var row = previous[(expense.Id, bankOnly)].FirstOrDefault() ??
                    (session is { } active && connection is { } saved
                        ? new TransactionRow(expense, active, (change, token) => api.SaveExpenseCategoryAsync(saved, change, token), bankOnly)
                        : new TransactionRow(expense, null, null, bankOnly));
                var bankDetail = transaction.Bank is null ? "Гараар бүртгэсэн" : isCredit ? "Банкны орлого" : "Банкны зарлага";
                var date = DateOnly.TryParseExact(transaction.Date, "yyyy-MM-dd", null, System.Globalization.DateTimeStyles.None, out var day)
                    ? day.ToString("yyyy.MM.dd") : transaction.Date ?? "";
                var direction = isCredit ? "+" : "−";
                var billName = transaction.BillId is { } billId ? billNames[billId].FirstOrDefault()?.Fields.Name : null;
                var linkedBill = transaction.LoanId is { } loanId
                    ? $"Зээлийн төлөлт · {Loans.FirstOrDefault(item => item.Loan.Id == loanId)?.Title ?? "Зээл"}"
                    : transaction.SavingsAccountId is { } accountId
                        ? $"Хадгаламжийн орлого · {SavingsAccounts.FirstOrDefault(item => item.Account.Id == accountId)?.Account.Name ?? "Хадгаламж"}"
                        : billName is not null ? $"Төлбөр · {billName}" : transaction.BillId is null ? "" : "Төлбөртэй холбосон";
                var linkable = transaction is { BillLinkable: true, BankOnly: false, BillId: null, Date: not null } && !isCredit;
                var receipt = transaction.Bank is { } bank ? new ReceiptDetail(Money(bank.Amount), Money(bank.Balance),
                    bank.OccurredAt is { } time ? TimeZoneDate(time) : date, bank.Note ?? "") : null;
                row.Apply(expense, categories, date, $"{direction}{Money(Math.Abs(transaction.Amount))}", bankDetail,
                    linkable ? transaction : null, linkedBill, receipt,
                    transaction.LoanLinkable || transaction.SavingsLinkable ? transaction : null);
                next.Add(row);
            }
            var visible = next.ToHashSet();
            next.AddRange(Transactions.Where(row => row.HasPending && !visible.Contains(row)));
        }
        if (Transactions.SequenceEqual(next)) return;
        Transactions = next.ToArray();
        OnChanged(nameof(Transactions));
        OnChanged(nameof(RecentTransactions));
        OnChanged(nameof(HasLedgerRows));
    }

    public async Task<SavingsDraft> SuggestSavingsAsync(CancellationToken token, decimal? futureSalary)
    {
        var (saved, active) = SavingsConnection();
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(active.Cancellation, token);
        return await api.SuggestSavingsAsync(saved, cancellation.Token, futureSalary);
    }

    public FutureSalaryPlan? ReadFutureSalaryPlan()
    {
        if (connection is not { } saved) return null;
        try { return settings.ReadFutureSalaryPlan(saved.Scope); }
        catch (Exception error) when (IsStorageError(error) || error is CryptographicException or FormatException)
        {
            throw new LifeApiException("Энэ компьютерт хадгалсан ирэх цалингийн төлөвлөгөөг уншиж чадсангүй.");
        }
    }

    public async Task SaveSavingsPlanAsync(string operationId, SavingsDraft draft, SavingsPlan plan, CancellationToken token)
    {
        var (saved, active) = SavingsConnection();
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(active.Cancellation, token);
        if (draft.FutureSalary is not { } salary)
        {
            await api.SaveSavingsPlanAsync(saved, operationId, draft, cancellation.Token);
            active.Refresh();
            return;
        }
        await api.ValidateFutureSalaryPlanAsync(saved, draft, cancellation.Token);
        cancellation.Token.ThrowIfCancellationRequested();
        try { settings.SaveFutureSalaryPlan(saved.Scope, new(salary, plan)); }
        catch (Exception error) when (IsStorageError(error) || error is CryptographicException)
        {
            throw new LifeApiException("Ирэх цалингийн төлөвлөгөөг энэ компьютерт хадгалж чадсангүй.");
        }
    }

    public async Task TransferSavingsAsync(SavingsTransfer transfer, CancellationToken token)
    {
        var (saved, active) = SavingsConnection();
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(active.Cancellation, token);
        await api.TransferSavingsAsync(saved, transfer, cancellation.Token);
        active.Refresh();
    }

    private (LifeConnection, SyncSession) SavingsConnection() =>
        connection is { } saved && session is { } active ? (saved, active)
            : throw new LifeApiException("Тохиргооноос Life серверт холбогдоно уу.");

    private void AttachPc(LifeConnection saved, (PcRegistration State, string Token) registration)
    {
        var (state, credential) = registration;
        remote = new RemoteShutdown(state, credential,
            (request, token) => api.DesktopAsync(saved, request, credential, token), settings.WritePc, ShutdownExecutor.Execute);
        remote.Changed += UpdateRemote;
        remote.CountdownStarted += () =>
        {
            PcCountdownStarted?.Invoke();
            Notify?.Invoke(new(AlertKind.Document, "Android-оос унтраах хүсэлт ирлээ",
                "30 секундын тооллыг Life-ийн тохиргоо эсвэл мэдэгдлийн хэсгээс цуцална уу."));
        };
        PcName = savedPcName = state.Name;
    }

    private async Task ConfigurePcAsync(bool enable)
    {
        if (connection is not { } saved || disposed)
            return;
        var name = PcName.Trim();
        if (enable && (name.Length == 0 || name.Length > 80))
        {
            remoteError = "Компьютерийн нэрийг 80 хүртэлх тэмдэгтээр оруулна уу.";
            UpdateRemote();
            return;
        }
        remoteError = "";
        try
        {
            if (remote is null && enable)
                AttachPc(saved, settings.ReadPc(saved.Scope) ?? settings.CreatePc(saved.Scope, name));
            if (remote is { } current)
            {
                await current.ConfigureAsync(name, enable);
                savedPcName = current.Name;
            }
        }
        catch (Exception error) when (IsStorageError(error))
        {
            remoteError = "Алсаас унтраах тохиргоог хадгалж чадсангүй.";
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
            ConnectionMessage = "Гар утасны нууц түлхүүрээ оруулаад холболтыг шалгана уу.";
            PreferencesMessage = "Импортолсон тохиргоог шалгана уу. Хадгалахын өмнө Life-ийн өмнөх хувилбарын автоматаар эхлэх тохиргоог унтраагаад аппыг хаана уу.";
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
            savedStartup = StartWithWindows;
            PreferencesMessage = "Windows-ийн тохиргоог хадгаллаа.";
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
            PreferencesMessage = $"Товчны хослолыг хадгаллаа · {next}";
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
            PreferencesMessage = "Товчны хослолыг идэвхгүй болголоо.";
        }
        catch (Exception error) when (IsStorageError(error)) { PreferencesMessage = error.Message; }
    }

    private string Money(decimal? value) => FormatMoney(value, DisplaySnapshot?.Currency ?? "MNT");

    internal static string SavingsMoney(decimal? value) => FormatMoney(value, "MNT");

    internal static string FormatMoney(decimal? value, string currency) => value is { } amount
        ? $"{amount:#,##0.##} {(currency == "MNT" ? "₮" : currency)}" : "—";

    private string CategoryName(string? category) =>
        DisplaySnapshot?.Spend?.Categories?.FirstOrDefault(item => item is not null && item.Id == category)?.Label ?? category ?? "";

    private static string TimeZoneDate(DateTimeOffset date) =>
        TimeZoneInfo.ConvertTimeBySystemTimeZoneId(date, LifeConnection.TimeZone).ToString("yyyy.MM.dd HH:mm");

    private static DateOnly GetBillDate(DateTimeOffset now) =>
        DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(now, LifeConnection.TimeZone).DateTime);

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
        CloseEncrypted();
        session?.Dispose();
        Editor?.Dispose();
        remote?.Dispose();
        api.Dispose();
        lifetime.Dispose();
        security?.Dispose();
    }
}
