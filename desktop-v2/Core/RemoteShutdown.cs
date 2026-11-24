namespace Life.Core;

public sealed record PcCommand(string Id, string Status, long ExpiresAt);
public sealed record PcDevice(string Id, bool Enabled, PcCommand[]? Commands);
public sealed record PcReply(bool Ok, long ServerTime, PcDevice[]? Devices, PcCommand? Command, bool Execute);
public sealed record PcRequest(string Action, string DeviceId, string? CommandId = null, string? Token = null,
    string? Name = null, bool? Enabled = null, string? Message = null);
public sealed record PcReport(string CommandId, string Action, string Message);
public sealed record PcRegistration(Guid Scope, string DeviceId, string Name, bool Enabled, bool DisablePending,
    string[] Consumed, PcReport[] Reports);

public sealed class RemoteShutdown : IDisposable
{
    private readonly Func<PcRequest, CancellationToken, Task<PcReply>> request;
    private readonly Action<PcRegistration> save;
    private readonly Action execute;
    private readonly TimeProvider time;
    private readonly CancellationTokenSource lifetime = new();
    private PcRegistration state;
    private readonly string token;
    private Countdown? countdown;
    private bool pending;
    private bool syncing;
    private bool suspended;
    private bool disposed;
    private long epoch;
    private DateTimeOffset lastTick;
    private string message;

    private sealed record Countdown(string Id, long Claimed, long Started, TimeSpan Available)
    {
        public bool Authorizing { get; set; }
    }

    public RemoteShutdown(PcRegistration state, string token, Func<PcRequest, CancellationToken, Task<PcReply>> request,
        Action<PcRegistration> save, Action execute, TimeProvider? time = null)
    {
        this.state = state;
        this.token = token;
        this.request = request;
        this.save = save;
        this.execute = execute;
        this.time = time ?? TimeProvider.System;
        lastTick = this.time.GetUtcNow();
        message = state.Enabled ? "Android-оос хүсэлт хүлээн авахад бэлэн." : "Алсаас унтраах тохиргоо идэвхгүй.";
    }

    public bool HasCountdown => countdown is not null;
    public string Name => state.Name;
    public bool SettingUp { get; private set; }
    public string Status => countdown is { } active && !active.Authorizing
        ? $"{Math.Max(0, Math.Ceiling(30 - time.GetElapsedTime(active.Claimed).TotalSeconds))} секундын дараа унтарна."
        : message;

    public event Action? Changed;
    public event Action? CountdownStarted;

    public async Task ConfigureAsync(string name, bool enable)
    {
        if (SettingUp || disposed)
            return;
        name = name.Trim();
        if (enable && (name.Length == 0 || name.Length > 80))
        {
            Update("Компьютерийн нэрийг 80 хүртэлх тэмдэгтээр оруулна уу.");
            return;
        }
        if (name.Length == 0)
            name = state.Name;

        SettingUp = true;
        CancelLocal("Алсаас унтраах тохиргоо өөрчлөгдлөө.");
        try
        {
            // Persist the device ID before contacting Android's backend. A lost
            // registration response can then retry using the same PC identity.
            state = state with { Name = name, Enabled = false, DisablePending = !enable };
            save(state);
            var result = await request(new("register", state.DeviceId, Token: token, Name: name, Enabled: enable), lifetime.Token);
            if (disposed)
                return;
            var device = result.Devices?.SingleOrDefault(d => d.Id == state.DeviceId);
            if (device?.Enabled != enable)
                throw new LifeApiException("Компьютерийн бүртгэлийг баталгаажуулж чадсангүй.");
            SetState(state with { Enabled = enable, DisablePending = false });
            Update(enable ? "Android-оос хүсэлт хүлээн авахад бэлэн." : "Алсаас унтраах тохиргоо идэвхгүй.");
            Refresh();
        }
        catch (Exception error) when (IsExpected(error))
        {
            if (!disposed)
                Update(enable ? "Компьютерийг бүртгэж чадсангүй. Алсаас унтраах тохиргоог дахин идэвхжүүлнэ үү."
                    : "Энэ компьютерт алсаас унтраах тохиргоо идэвхгүй. Дараагийн синкээр серверийн тохиргоог шинэчилнэ.");
        }
        finally
        {
            SettingUp = false;
            if (!disposed)
            {
                Changed?.Invoke();
                if (pending)
                    Refresh();
            }
        }
    }

    public void Refresh(bool debounce = false)
    {
        if (disposed || suspended)
            return;
        pending = true;
        if (!syncing && !SettingUp)
            _ = SyncAsync(debounce);
    }

    private async Task SyncAsync(bool debounce)
    {
        syncing = true;
        try
        {
            while (pending && !disposed && !suspended && !SettingUp)
            {
                var ct = lifetime.Token;
                if (debounce)
                    await Task.Delay(250, ct);
                if (disposed || suspended || SettingUp)
                    break;
                pending = false;
                debounce = true;
                var ticket = epoch;
                foreach (var report in state.Reports)
                {
                    try
                    {
                        await request(new(report.Action, state.DeviceId, report.CommandId, Message: report.Message), ct);
                    }
                    catch (LifeApiException error) when (error.Rejected)
                    {
                        // The command was pruned or is otherwise no longer reportable.
                    }
                    if (disposed || ticket != epoch)
                        break;
                    SetState(state with { Reports = state.Reports.Where(entry => entry != report).ToArray() });
                }

                if (disposed || ticket != epoch)
                    continue;
                if (state.DisablePending)
                {
                    await request(new("register", state.DeviceId, Token: token, Name: state.Name, Enabled: false), ct);
                    if (!disposed && ticket == epoch)
                    {
                        SetState(state with { DisablePending = false });
                        Update("Алсаас унтраах тохиргоо идэвхгүй.");
                    }
                }
                if (!state.Enabled || disposed || ticket != epoch)
                    continue;

                var started = time.GetTimestamp();
                var result = await request(new("sync", state.DeviceId), ct);
                if (disposed || ticket != epoch)
                    continue;
                var device = result.Devices?.SingleOrDefault(d => d.Id == state.DeviceId);
                if (device is not { Enabled: true })
                {
                    CancelLocal("Серверт алсаас унтраах тохиргоо идэвхгүй байна.");
                    SetState(state with { Enabled = false });
                    continue;
                }
                if (countdown is { } current)
                {
                    if (!current.Authorizing && device.Commands?.Any(c => c.Id == current.Id && c.Status == "countdown") != true)
                        CancelLocal("Унтраах хүсэлтийг цуцалсан эсвэл хугацаа нь дууссан байна.");
                    continue;
                }
                var command = device.Commands?.FirstOrDefault(c => c.Status == "pending" && c.ExpiresAt > result.ServerTime + 30_000
                    && !state.Consumed.Contains(c.Id));
                if (command is null)
                    continue;

                var claim = await request(new("claim", state.DeviceId, command.Id), ct);
                if (disposed || claim.Command is not { Status: "countdown" } claimed || claimed.Id != command.Id)
                    continue;
                if (ticket != epoch || SettingUp || suspended)
                {
                    Queue(command.Id, "cancel", "Хүсэлтийг хүлээн авах үед унтраах үйлдлийг цуцаллаа.");
                    continue;
                }
                var available = TimeSpan.FromMilliseconds(Math.Clamp(command.ExpiresAt - result.ServerTime, 0, 60_000));
                if (available - time.GetElapsedTime(started) <= TimeSpan.FromSeconds(30))
                {
                    Queue(command.Id, "cancel", "Тоолол дуусахаас өмнө хүсэлтийн хугацаа дууслаа.");
                    continue;
                }

                SetState(state with { Consumed = state.Consumed.Append(command.Id).TakeLast(200).ToArray() });
                countdown = new(command.Id, time.GetTimestamp(), started, available);
                CountdownStarted?.Invoke();
                Changed?.Invoke();
            }
        }
        catch (Exception error) when (IsExpected(error))
        {
            if (!disposed)
            {
                if (HasCountdown)
                    CancelLocal("Холболтын алдааны улмаас унтраахыг цуцаллаа.");
                else
                    Update("Алсын удирдлагыг синк хийж чадсангүй. Шинэчлээд дахин оролдоно уу.");
            }
        }
        finally
        {
            syncing = false;
            if (pending && !disposed && !suspended && !SettingUp)
                Refresh();
        }
    }

    public void Tick(bool resumed = false)
    {
        var now = time.GetUtcNow();
        if (resumed || now < lastTick || now - lastTick > TimeSpan.FromSeconds(5))
            CancelLocal("Компьютер унтах горимд орсон эсвэл цаг өөрчлөгдсөн тул унтраахыг цуцаллаа.");
        lastTick = now;
        if (countdown is not { } current)
            return;
        if (time.GetElapsedTime(current.Started) >= current.Available)
            CancelLocal("Унтраах хүсэлтийн хугацаа дууслаа.");
        else if (!current.Authorizing && time.GetElapsedTime(current.Claimed) >= TimeSpan.FromSeconds(30))
            _ = BeginAsync(current);
        else
            Changed?.Invoke();
    }

    public void Suspend()
    {
        suspended = true;
        CancelLocal("Компьютер унтах горимд орохын өмнө унтраахыг цуцаллаа.");
    }

    public void Resume()
    {
        suspended = false;
        Refresh();
    }

    public void CancelLocal(string reason)
    {
        epoch++;
        if (countdown is not { } current)
            return;
        countdown = null;
        Update(reason);
        Queue(current.Id, current.Authorizing ? "failed" : "cancel", reason);
    }

    private async Task BeginAsync(Countdown current)
    {
        current.Authorizing = true;
        Update("Унтраах зөвшөөрлийг шалгаж байна…");
        var started = time.GetTimestamp();
        var wallStarted = time.GetUtcNow();
        var outcome = "Зөвшөөрөл авах боломжгүй тул унтраахыг цуцаллаа.";
        var accepted = false;
        try
        {
            var result = await request(new("begin", state.DeviceId, current.Id), lifetime.Token);
            if (!disposed && countdown == current && !suspended && state.Enabled && result.Execute
                && result.Command is { Status: "executing" } command && command.Id == current.Id
                && time.GetElapsedTime(current.Started) < current.Available
                && time.GetElapsedTime(started) < TimeSpan.FromSeconds(5)
                && time.GetUtcNow() - wallStarted >= TimeSpan.Zero
                && time.GetUtcNow() - wallStarted < TimeSpan.FromSeconds(5))
            {
                execute();
                accepted = true;
                outcome = "Windows унтраах хүсэлтийг хүлээн авлаа. Хадгалаагүй ажил байвал унтрахгүй байж магадгүй.";
            }
        }
        catch (Exception error) when (IsExpected(error))
        {
            if (error is System.ComponentModel.Win32Exception)
                outcome = "Windows унтраах хүсэлтийг хүлээж авсангүй.";
        }
        if (disposed || countdown != current)
            return;
        countdown = null;
        Update(outcome);
        Queue(current.Id, accepted ? "accepted" : "failed", outcome);
        Refresh();
    }

    private void Queue(string id, string action, string reason)
    {
        try
        {
            SetState(state with { Reports = state.Reports.Append(new(id, action, reason)).ToArray() });
        }
        catch (Exception error) when (IsExpected(error))
        {
            // The process can still retry pending results until storage is writable.
            state = state with { Reports = state.Reports.Append(new(id, action, reason)).ToArray() };
            Update(reason + " Үр дүнгийн тайланг хадгалж чадсангүй.");
        }
        Refresh();
    }

    private void SetState(PcRegistration next)
    {
        save(next);
        state = next;
    }

    private void Update(string next)
    {
        message = next;
        Changed?.Invoke();
    }

    private static bool IsExpected(Exception error) => error is LifeApiException or HttpRequestException
        or IOException or UnauthorizedAccessException or OperationCanceledException or System.ComponentModel.Win32Exception;

    public void Dispose()
    {
        if (disposed)
            return;
        suspended = true;
        CancelLocal("Life-ийн холболт тасарсан тул унтраахыг цуцаллаа.");
        disposed = true;
        lifetime.Cancel();
        lifetime.Dispose();
    }
}
