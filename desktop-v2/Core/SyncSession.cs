using System.Diagnostics;

namespace Life.Core;

public enum SyncState { Loading, Ready, Stale, Unauthorized, Failed }
public enum AlertKind { Expense, Heater, Fasting, Document, Electricity }
public sealed record Alert(AlertKind Kind, string Title, string Body);
public sealed record CachedWorkspace(Guid Scope, DateTimeOffset LastSync, Snapshot Snapshot);
public sealed record BackgroundCache(Guid Scope, HeaterSchedule? Heater, string[]? ExpenseIds,
    DateTimeOffset? ExpenseBaseline, string[]? FastingReminderIds, DateOnly? LastElectricityReminder = null);

public sealed class IdHistory
{
    private readonly int capacity;
    private readonly Queue<string> order = new();
    private readonly HashSet<string> ids = new(StringComparer.Ordinal);

    public IdHistory(int capacity, IEnumerable<string>? initial = null)
    {
        this.capacity = capacity;
        foreach (var id in initial ?? [])
            Add(id);
    }

    public string[] Values => order.ToArray();

    public bool Add(string? id)
    {
        if (string.IsNullOrWhiteSpace(id) || id.Length > 256 || !ids.Add(id))
            return false;
        order.Enqueue(id);
        if (order.Count > capacity)
            ids.Remove(order.Dequeue());
        return true;
    }
}

// Call from one synchronization context. Every async continuation and Pusher callback
// returns to that context, keeping reads, invalidations and session replacement ordered.
public sealed class SyncSession : IDisposable
{
    private static readonly HashSet<string> SnapshotPaths = new(StringComparer.Ordinal)
    {
        "spend/data.json", "spend/logs.json", "spend/salary-logs.json", "spend/steam-wishlist.json",
        "state/planner.json", "subscriptions/data.json", "status/data.json", "fasting/data.json", "electricity/data.json",
    };

    private static readonly Dictionary<string, string> DocumentLabels = new(StringComparer.Ordinal)
    {
        ["status/data.json"] = "Халаагуурын хуваарь",
        ["state/planner.json"] = "Хадгаламж",
        ["subscriptions/data.json"] = "Төлбөр",
        ["movies/data.json"] = "Кино",
        ["notes/data.json"] = "Тэмдэглэл",
        ["korean/data.json"] = "Солонгос хэл",
    };

    private readonly LifeConnection connection;
    private static readonly TimeZoneInfo Ulaanbaatar = TimeZoneInfo.FindSystemTimeZoneById(LifeConnection.TimeZone);
    private readonly ILifeApi api;
    private readonly IRealtime realtime;
    private readonly Action<BackgroundCache> saveCache;
    private readonly IdHistory operations = new(1000);
    private readonly IdHistory expenses;
    private readonly FastingTracker fasting;
    private readonly Dictionary<string, Expense> provisional = new(StringComparer.Ordinal);
    private readonly HashSet<string> changeLabels = new(StringComparer.Ordinal);
    private readonly CancellationTokenSource lifetime = new();
    private CancellationTokenSource? socket;
    private (Uri Uri, string Channel)? socketTarget;
    private DateTimeOffset? expenseBaseline;
    private DateOnly? lastElectricityReminder;
    private HeaterStatus? previousHeater;
    private DateTimeOffset fastingServerTime;
    private long fastingAnchor;
    private FastingSnapshot? usableFasting;
    private bool fastingReconciled;
    private bool pending;
    private bool refreshing;
    private bool disposed;

    public Snapshot? Current { get; private set; }
    public long ReadsStarted { get; private set; }
    public long ReadsApplied { get; private set; }
    public CancellationToken Cancellation => lifetime.Token;
    public HeaterSchedule? Heater { get; private set; }
    public SyncState State { get; private set; } = SyncState.Loading;
    public RealtimeState Live { get; private set; }
    public string? Error { get; private set; }
    public string? CacheError { get; private set; }
    public DateTimeOffset? LastSync { get; private set; }
    public DateTimeOffset FastingNow => fastingServerTime + Stopwatch.GetElapsedTime(fastingAnchor);
    public bool IsRefreshing => refreshing;
    public bool IsFromDisk { get; private set; }
    public IEnumerable<Expense> Expenses =>
        provisional.Values.Concat(Current?.Spend?.Expenses ?? [])
            .Where(e => e is not null && !string.IsNullOrWhiteSpace(e.Id)).DistinctBy(e => e.Id);

    public event Action? Changed;
    public event Action<CachedWorkspace>? SnapshotConfirmed;
    public event Action<Alert>? Notify;
    public event Action<string>? DocumentChanged;
    public event Action? Subscribed;
    public event Action<string?>? ReleaseAvailable;
    public event Action? RealtimeInterrupted;

    public SyncSession(LifeConnection connection, ILifeApi api, IRealtime realtime, BackgroundCache? cache,
        Action<BackgroundCache> saveCache)
    {
        this.connection = connection;
        this.api = api;
        this.realtime = realtime;
        this.saveCache = saveCache;
        if (cache?.Scope != connection.Scope)
            cache = null;
        Heater = cache?.Heater;
        previousHeater = Heater?.At(DateTimeOffset.UtcNow);
        expenses = new(10000, cache?.ExpenseIds);
        expenseBaseline = cache?.ExpenseBaseline;
        lastElectricityReminder = cache?.LastElectricityReminder;
        fasting = new(cache?.FastingReminderIds ?? []);
    }

    public void Start(Snapshot? validated = null, CachedWorkspace? cached = null)
    {
        if (validated is not null)
            Apply(validated);
        else
        {
            if (cached?.Scope == connection.Scope)
            {
                Current = cached.Snapshot;
                LastSync = cached.LastSync;
                State = SyncState.Stale;
                IsFromDisk = true;
            }
            Refresh();
        }
    }

    public void Refresh(bool debounce = false)
    {
        if (disposed)
            return;
        pending = true;
        if (!refreshing)
            _ = DrainAsync(debounce);
    }

    public void PrepareForResume()
    {
        fastingReconciled = false;
    }

    public void Tick(DateTimeOffset now, bool resumed = false, bool fastingEnabled = true)
    {
        var status = Heater?.At(now);
        if (previousHeater is { Active: true } previous && status is { Active: true } current && previous.On != current.On)
            Notify?.Invoke(new(AlertKind.Heater, resumed ? "Халаагуурын хуваарь үргэлжиллээ" : current.Label,
                "Хадгалсан хуваарийн дагуу төлөв өөрчлөгдлөө."));
        previousHeater = status;

        if (fastingEnabled && fastingReconciled && usableFasting is { } data)
        {
            var alert = fasting.Tick(data, FastingNow, TimeOnly.FromDateTime(now.LocalDateTime), out var changed);
            if (changed)
                PersistCache();
            if (alert is not null)
                Notify?.Invoke(alert);
        }
        if (State is SyncState.Ready or SyncState.Stale && Current?.Electricity is { StartedOn: { } started, LatestReading: { } latest })
        {
            var local = TimeZoneInfo.ConvertTime(now, Ulaanbaatar);
            var due = new DateOnly(local.Year, local.Month, 15);
            if (local.Day < 15 || (local.Day == 15 && local.Hour < 21))
                due = due.AddMonths(-1);
            if (started <= due && latest < due && (lastElectricityReminder is null || lastElectricityReminder < due))
            {
                lastElectricityReminder = due;
                PersistCache();
                Notify?.Invoke(new(AlertKind.Electricity, "Цахилгааны заалт оруулах цаг боллоо",
                    $"{due:yyyy-MM-dd}-ны мөчлөгийг хаахын тулд тоолуурын нийт заалтыг оруулна уу."));
            }
        }
    }

    private async Task DrainAsync(bool debounce)
    {
        var token = lifetime.Token;
        refreshing = true;
        Changed?.Invoke();
        try
        {
            while (pending && !disposed)
            {
                if (debounce)
                    await Task.Delay(300, token);
                pending = false;
                debounce = true;
                var previousProvisional = provisional.Keys.ToArray();
                PublishDocumentAlerts();
                try
                {
                    ReadsStarted++;
                    var snapshot = await api.SnapshotAsync(connection, token);
                    if (disposed)
                        return;
                    foreach (var id in previousProvisional)
                        provisional.Remove(id);
                    ReadsApplied = ReadsStarted;
                    Apply(snapshot);
                }
                catch (OperationCanceledException) when (disposed) { return; }
                catch (Exception error) when (error is LifeApiException or HttpRequestException or OperationCanceledException or IOException)
                {
                    if (disposed)
                        return;
                    if (connection.SessionAccess is not null)
                    {
                        Current = null;
                        Heater = null;
                        usableFasting = null;
                        provisional.Clear();
                        EnsureSocket(null);
                    }
                    State = error is LifeApiException { Unauthorized: true } ? SyncState.Unauthorized
                        : Current is not null || Heater is not null ? SyncState.Stale : SyncState.Failed;
                    Error = error is LifeApiException ? error.Message : "Life серверт холбогдож чадсангүй.";
                    fastingReconciled = false;
                    Changed?.Invoke();
                }
            }
        }
        catch (OperationCanceledException) when (disposed) { }
        finally
        {
            refreshing = false;
            if (!disposed)
                Changed?.Invoke();
        }
    }

    private void Apply(Snapshot snapshot)
    {
        var rows = (snapshot.Spend?.Expenses ?? []).Where(e => e is not null).ToArray();
        foreach (var row in rows)
        {
            if (!string.IsNullOrWhiteSpace(row.Id))
                provisional.Remove(row.Id);
        }
        TrackExpenses(rows, snapshot.Currency, snapshot.Spend?.Categories);
        expenseBaseline ??= snapshot.Spend is null ? null : snapshot.GeneratedAt;
        if (snapshot.Heater is null || !snapshot.Heater.SameAs(Heater))
        {
            Heater = snapshot.Heater;
            previousHeater = Heater?.At(DateTimeOffset.UtcNow);
        }

        Current = snapshot with
        {
            SteamWishlist = snapshot.SteamWishlist ?? Current?.SteamWishlist,
            Electricity = snapshot.Electricity ?? Current?.Electricity,
        };
        usableFasting = snapshot.Fasting;
        fastingServerTime = snapshot.Fasting?.ServerTime is { } serverTime && serverTime != default ? serverTime : snapshot.GeneratedAt;
        fastingAnchor = Stopwatch.GetTimestamp();
        fasting.Reconcile(usableFasting, fastingServerTime);
        fastingReconciled = true;
        IsFromDisk = false;
        State = SyncState.Ready;
        Error = null;
        var syncedAt = DateTimeOffset.UtcNow;
        LastSync = syncedAt;
        PersistCache();
        EnsureSocket(snapshot.Realtime);
        SnapshotConfirmed?.Invoke(new(connection.Scope, syncedAt, Current));
        Changed?.Invoke();
    }

    private void EnsureSocket(RealtimeConfig? config)
    {
        (Uri Uri, string Channel)? wanted = config?.SocketUri() is { } uri ? (uri, config.Channel!) : null;
        if (wanted == socketTarget)
            return;
        socket?.Cancel();
        socket?.Dispose();
        socket = null;
        socketTarget = wanted;
        Live = wanted is null ? RealtimeState.Unavailable : RealtimeState.Connecting;
        if (wanted is null)
            return;

        socket = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        _ = WatchSocketAsync(wanted.Value.Uri, wanted.Value.Channel, socket.Token);
    }

    private async Task WatchSocketAsync(Uri wanted, string channel, CancellationToken token)
    {
        try
        {
            await realtime.RunAsync(wanted, channel, (requestedChannel, socketId, deadline) =>
                api.AuthorizeRealtimeAsync(connection, requestedChannel, socketId, deadline), message =>
            {
                if (!disposed && !token.IsCancellationRequested)
                    OnRealtime(message);
            }, token);
        }
        catch (OperationCanceledException) when (token.IsCancellationRequested) { }
    }

    private void OnRealtime(RealtimeMessage message)
    {
        if (message.UpdatesSubscribed || message.ReleaseVersion is not null)
            ReleaseAvailable?.Invoke(message.ReleaseVersion);
        if (message.State is { } state)
        {
            var wasSubscribed = Live == RealtimeState.Subscribed;
            Live = state;
            if (state == RealtimeState.Subscribed)
            {
                Refresh(debounce: true);
                Subscribed?.Invoke();
            }
            else if (state == RealtimeState.Reconnecting)
            {
                fastingReconciled = false;
                if (wasSubscribed)
                    RealtimeInterrupted?.Invoke();
            }
            Changed?.Invoke();
        }
        if (message.Document is { } change && !string.IsNullOrWhiteSpace(change.Pathname)
            && change.Pathname.Length <= 256 && operations.Add(change.OperationId))
        {
            DocumentChanged?.Invoke(change.Pathname);
            if (DocumentLabels.TryGetValue(change.Pathname, out var label))
                changeLabels.Add(label);
            if (change.Pathname == "fasting/data.json")
                fastingReconciled = false;
            if (SnapshotPaths.Contains(change.Pathname))
                Refresh(debounce: true);
            else if (changeLabels.Count > 0)
                PublishDocumentAlerts();
        }
        if (message.Expense is { } expense)
        {
            var added = TrackExpenses(expense.AddedExpenses ?? [], expense.Currency ?? Current?.Currency, expense.Spend?.Categories);
            if (added.Count == 0)
                return;
            foreach (var row in added)
                provisional[row.Id] = row;
            PersistCache();
            Changed?.Invoke();
            Refresh(debounce: true);
        }
    }

    private List<Expense> TrackExpenses(IEnumerable<Expense> rows, string? currency, Category[]? categories)
    {
        var added = new List<Expense>();
        foreach (var row in rows)
        {
            if (row is not null && expenses.Add(row.Id) && expenseBaseline is { } baseline && row.CreatedAt > baseline)
                added.Add(row);
        }
        if (added.Count == 1)
        {
            var row = added[0];
            var label = string.IsNullOrWhiteSpace(row.Note)
                ? categories?.FirstOrDefault(c => c is not null && c.Id == row.Category)?.Label ?? row.Category : row.Note;
            label = new string((label ?? "").Where(c => !char.IsControl(c)).Take(100).ToArray());
            Notify?.Invoke(new(AlertKind.Expense, "Шинэ зарлага",
                $"{row.Amount:#,##0.##} {(currency == "MNT" ? "₮" : currency)} {label}".Trim()));
        }
        else if (added.Count > 1)
            Notify?.Invoke(new(AlertKind.Expense, "Шинэ зарлагууд", $"{added.Count} шинэ бүртгэл"));
        return added;
    }

    private void PublishDocumentAlerts()
    {
        if (changeLabels.Count == 0)
            return;
        Notify?.Invoke(new(AlertKind.Document, "Life шинэчлэгдлээ", string.Join(", ", changeLabels.Order())));
        changeLabels.Clear();
    }

    private void PersistCache()
    {
        try
        {
            saveCache(new(connection.Scope, Heater, expenses.Values, expenseBaseline, fasting.Delivered, lastElectricityReminder));
            CacheError = null;
        }
        catch (IOException) { CacheError = "Өгөгдлийг түр хадгалж чадсангүй."; }
        catch (UnauthorizedAccessException) { CacheError = "Өгөгдлийг түр хадгалж чадсангүй."; }
    }

    public void Dispose()
    {
        if (disposed)
            return;
        disposed = true;
        lifetime.Cancel();
        socket?.Dispose();
        lifetime.Dispose();
    }
}
