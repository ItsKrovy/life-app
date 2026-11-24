using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Runtime.CompilerServices;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed class HeaterEditor : INotifyPropertyChanged, IDisposable
{
    private readonly Func<HeaterWrite?, CancellationToken, Task<HeaterDocument>> request;
    private readonly Action refreshDashboard;
    private readonly CancellationTokenSource lifetime = new();
    private HeaterDocument? baseline;
    private HeaterDocument? conflicting;
    private HeaterWrite? pendingWrite;
    private long editVersion;
    private long sentEditVersion;
    private bool reading;
    private bool saving;
    private bool readPending;
    private bool dirty;
    private bool disposed;
    private bool enabled;
    private bool repeating;
    private string ranges = "";
    private string start = "";
    private string interval = "";
    private string onTime = "";
    private string message = "Засахын тулд хуваарийг ачаална уу.";

    public HeaterEditor(Func<HeaterWrite?, CancellationToken, Task<HeaterDocument>> request, Action refreshDashboard)
    {
        this.request = request;
        this.refreshDashboard = refreshDashboard;
        RefreshCommand = new ActionCommand(Refresh);
        SaveCommand = new ActionCommand(() => _ = SaveAsync(),
            () => baseline is not null && conflicting is null && !reading && !saving && (dirty || pendingWrite is not null));
        UseLatestCommand = new ActionCommand(() => Resolve(keepEdits: false), () => conflicting is not null && !saving);
        KeepEditsCommand = new ActionCommand(() => Resolve(keepEdits: true), () => conflicting is not null && !saving);
    }

    public event PropertyChangedEventHandler? PropertyChanged;
    public ActionCommand RefreshCommand { get; }
    public ActionCommand SaveCommand { get; }
    public ActionCommand UseLatestCommand { get; }
    public ActionCommand KeepEditsCommand { get; }
    public bool HasSchedule => baseline is not null;
    public bool HasOpenEdits => dirty || saving || pendingWrite is not null || conflicting is not null;
    public bool Conflict => conflicting is not null;
    public string SaveLabel => pendingWrite is not null && !saving ? "Дахин хадгалах" : "Хуваарь хадгалах";
    public bool Enabled { get => enabled; set => Edit(ref enabled, value); }
    public bool Repeating
    {
        get => repeating;
        set
        {
            Edit(ref repeating, value);
            Changed(nameof(Daily));
        }
    }
    public bool Daily => !Repeating;
    public string Ranges { get => ranges; set => Edit(ref ranges, value); }
    public string Start { get => start; set => Edit(ref start, value); }
    public string Interval { get => interval; set => Edit(ref interval, value); }
    public string OnTime { get => onTime; set => Edit(ref onTime, value); }
    public string Message
    {
        get => message;
        private set
        {
            message = value;
            Changed();
        }
    }

    public void Refresh()
    {
        if (disposed)
            return;
        readPending = true;
        if (!reading && !saving)
            _ = ReadAsync();
    }

    private async Task ReadAsync()
    {
        var token = lifetime.Token;
        reading = true;
        UpdateCommands();
        try
        {
            while (readPending && !disposed)
            {
                readPending = false;
                if (baseline is null)
                    Message = "Халаагуурын хуваарийг ачаалж байна…";
                try
                {
                    var latest = await request(null, token);
                    if (disposed)
                        return;
                    if (pendingWrite is not null)
                        continue; // Retrying the exact operation resolves an ambiguous acknowledgement first.
                    if (dirty && latest.Version != baseline?.Version)
                    {
                        conflicting = latest;
                        Message = "Хуваарийг өөр төхөөрөмжөөс зассан байна. Аль хуваарийг хадгалахаа сонгоно уу.";
                    }
                    else if (!dirty)
                    {
                        Load(latest);
                        Message = "Хуваарийг ачааллаа.";
                    }
                }
                catch (Exception error) when (IsRequestError(error))
                {
                    if (!disposed && pendingWrite is null)
                        Message = ErrorMessage(error);
                }
            }
        }
        finally
        {
            reading = false;
            UpdateCommands();
        }
    }

    private async Task SaveAsync()
    {
        var token = lifetime.Token;
        saving = true;
        UpdateCommands();
        try
        {
            do
            {
                if (pendingWrite is null)
                {
                    var now = DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture);
                    var schedule = BuildSchedule(now);
                    var original = baseline!.Schedule;
                    if ((schedule with { UpdatedAt = original.UpdatedAt }).SameAs(original))
                    {
                        Load(baseline);
                        Message = "Хуваарь шинэчлэгдсэн байна.";
                        break;
                    }
                    pendingWrite = new(Guid.NewGuid().ToString("N"), now, baseline.Version, schedule);
                    sentEditVersion = editVersion;
                }
                Message = "Хуваарийг хадгалж байна…";
                var saved = await request(pendingWrite, token);
                if (disposed)
                    return;
                pendingWrite = null;
                baseline = saved;
                dirty = sentEditVersion != editVersion;
                if (!dirty)
                    Load(saved);
                Message = "Хуваарийг хадгаллаа.";
                refreshDashboard();
                // Read before sending a trailing edit if an invalidation arrived during the write.
                if (readPending && dirty)
                {
                    await ReadAsync();
                    if (Conflict)
                        break;
                }
            } while (dirty && !disposed);
        }
        catch (ArgumentException error) { Message = error.Message; }
        catch (LifeApiException error) when (error.Conflict || error.Rejected)
        {
            pendingWrite = null;
            if (!disposed)
            {
                Message = error.Message;
                if (error.Conflict)
                    readPending = true;
            }
        }
        catch (Exception error) when (IsRequestError(error))
        {
            if (!disposed)
                Message = "Хадгалагдсан эсэхийг баталгаажуулж чадсангүй. Дахин оролдоно уу.";
        }
        finally
        {
            saving = false;
            UpdateCommands();
            if (readPending && !disposed)
                _ = ReadAsync();
        }
    }

    private HeaterSchedule BuildSchedule(string updatedAt)
    {
        var previous = baseline!.Schedule;
        if (Repeating)
        {
            if (!DateTime.TryParseExact(Start.Trim(), "yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture,
                    DateTimeStyles.None, out var date)
                || !int.TryParse(Interval, out var cycle) || !int.TryParse(OnTime, out var on)
                || cycle is < 2 or > 10080 || on < 1 || on >= cycle)
                throw new ArgumentException("Эхлэх цаг болон 2–10080 минутын мөчлөг оруулна уу. Ажиллах хугацаа мөчлөгөөс богино байна.");
            var zone = TimeZoneInfo.FindSystemTimeZoneById(LifeConnection.TimeZone);
            var timestamp = TimeZoneInfo.ConvertTimeToUtc(date, zone);
            if (previous.StartsAt is { } previousStart && FormatStart(previousStart) == Start.Trim())
                timestamp = previousStart.UtcDateTime;
            return previous with { Mode = "repeat", Enabled = Enabled, StartsAt = timestamp,
                IntervalMinutes = cycle, OnMinutes = on, UpdatedAt = updatedAt };
        }
        var periods = new List<HeaterPeriod>();
        foreach (var line in Ranges.Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
        {
            var pair = line.Split('-', StringSplitOptions.TrimEntries);
            if (pair.Length != 2 || !TimeOnly.TryParseExact(pair[0], "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var from)
                || !TimeOnly.TryParseExact(pair[1], "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var to)
                || from == to)
                throw new ArgumentException("Мөр бүрд HH:mm-HH:mm хэлбэрээр хугацаа оруулна уу. Эхлэх, дуусах цаг ялгаатай байна.");
            periods.Add(new(pair[0], pair[1]));
        }
        return previous with { Mode = "daily", Enabled = Enabled, Periods = periods.ToArray(), UpdatedAt = updatedAt };
    }

    private void Resolve(bool keepEdits)
    {
        if (conflicting is not { } latest)
            return;
        conflicting = null;
        if (keepEdits)
        {
            baseline = latest;
            Message = "Шинэ хуваарь дээр таны засварыг хадгалахад бэлэн байна.";
        }
        else
        {
            Load(latest);
            Message = "Хуваарийг ачааллаа.";
        }
        UpdateCommands();
    }

    private void Load(HeaterDocument value)
    {
        baseline = value;
        conflicting = null;
        dirty = false;
        var schedule = value.Schedule;
        enabled = schedule.Enabled;
        repeating = schedule.Mode == "repeat";
        ranges = string.Join(Environment.NewLine, (schedule.Periods ?? []).Select(period => $"{period.Start}-{period.End}"));
        start = schedule.StartsAt is { } date ? FormatStart(date) : "";
        interval = schedule.IntervalMinutes.ToString(CultureInfo.InvariantCulture);
        onTime = schedule.OnMinutes.ToString(CultureInfo.InvariantCulture);
        foreach (var name in new[] { nameof(HasSchedule), nameof(Enabled), nameof(Repeating), nameof(Daily),
                     nameof(Ranges), nameof(Start), nameof(Interval), nameof(OnTime) })
            Changed(name);
    }

    private static string FormatStart(DateTimeOffset date) =>
        TimeZoneInfo.ConvertTimeBySystemTimeZoneId(date, LifeConnection.TimeZone).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture);

    private void Edit<T>(ref T field, T value, [CallerMemberName] string? property = null)
    {
        if (EqualityComparer<T>.Default.Equals(field, value))
            return;
        field = value;
        dirty = true;
        editVersion++;
        if (!saving && !Conflict && pendingWrite is null)
            Message = "Хуваарьт хадгалаагүй өөрчлөлт байна.";
        Changed(property);
        UpdateCommands();
    }

    private static bool IsRequestError(Exception error) =>
        error is LifeApiException or System.Net.Http.HttpRequestException or OperationCanceledException or IOException;

    private static string ErrorMessage(Exception error) => error is LifeApiException
        ? error.Message : "Life серверт холбогдож чадсангүй. Шинэчлээд дахин оролдоно уу.";

    private void UpdateCommands()
    {
        Changed(nameof(Conflict));
        Changed(nameof(SaveLabel));
        SaveCommand.Update();
        UseLatestCommand.Update();
        KeepEditsCommand.Update();
    }

    private void Changed([CallerMemberName] string? property = null) => PropertyChanged?.Invoke(this, new(property));

    public void Dispose()
    {
        disposed = true;
        lifetime.Cancel();
        lifetime.Dispose();
    }
}
