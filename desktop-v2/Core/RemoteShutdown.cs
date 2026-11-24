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
        message = state.Enabled ? "Ready for Android requests." : "Remote shutdown is off.";
    }

    public bool HasCountdown => countdown is not null;
    public string Name => state.Name;
    public bool SettingUp { get; private set; }
    public string Status => countdown is { } active && !active.Authorizing
        ? $"Shutdown in {Math.Max(0, Math.Ceiling(30 - time.GetElapsedTime(active.Claimed).TotalSeconds))} seconds."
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
            Update("Enter a PC name with up to 80 characters.");
            return;
        }
        if (name.Length == 0)
            name = state.Name;

        SettingUp = true;
        CancelLocal("Remote shutdown settings changed.");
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
                throw new LifeApiException("Could not confirm the PC registration.");
            SetState(state with { Enabled = enable, DisablePending = false });
            Update(enable ? "Ready for Android requests." : "Remote shutdown is off.");
            Refresh();
        }
        catch (Exception error) when (IsExpected(error))
        {
            if (!disposed)
                Update(enable ? "Could not register this PC. Try enabling remote shutdown again."
                    : "Remote shutdown is off here. The server update will retry on sync.");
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
                        Update("Remote shutdown is off.");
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
                    CancelLocal("Remote shutdown is disabled on the server.");
                    SetState(state with { Enabled = false });
                    continue;
                }
                if (countdown is { } current)
                {
                    if (!current.Authorizing && device.Commands?.Any(c => c.Id == current.Id && c.Status == "countdown") != true)
                        CancelLocal("Shutdown canceled or expired.");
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
                    Queue(command.Id, "cancel", "Shutdown canceled during the claim.");
                    continue;
                }
                var available = TimeSpan.FromMilliseconds(Math.Clamp(command.ExpiresAt - result.ServerTime, 0, 60_000));
                if (available - time.GetElapsedTime(started) <= TimeSpan.FromSeconds(30))
                {
                    Queue(command.Id, "cancel", "The full countdown could not complete before expiry.");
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
                    CancelLocal("Shutdown canceled after a connection error.");
                else
                    Update("Remote control could not sync. Use Refresh to retry.");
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
            CancelLocal("Shutdown canceled after sleep or a clock interruption.");
        lastTick = now;
        if (countdown is not { } current)
            return;
        if (time.GetElapsedTime(current.Started) >= current.Available)
            CancelLocal("Shutdown request expired.");
        else if (!current.Authorizing && time.GetElapsedTime(current.Claimed) >= TimeSpan.FromSeconds(30))
            _ = BeginAsync(current);
        else
            Changed?.Invoke();
    }

    public void Suspend()
    {
        suspended = true;
        CancelLocal("Shutdown canceled before sleep.");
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
        Update("Checking final shutdown authorization…");
        var started = time.GetTimestamp();
        var wallStarted = time.GetUtcNow();
        var outcome = "Shutdown canceled. Authorization was unavailable.";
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
                outcome = "Windows accepted shutdown. Unsaved work may prevent it.";
            }
        }
        catch (Exception error) when (IsExpected(error))
        {
            if (error is System.ComponentModel.Win32Exception)
                outcome = "Windows did not accept shutdown.";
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
            Update(reason + " Could not persist the result report.");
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
        CancelLocal("Shutdown canceled when Life disconnected.");
        disposed = true;
        lifetime.Cancel();
        lifetime.Dispose();
    }
}
