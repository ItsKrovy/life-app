using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using Life.SecurityLab;

namespace desktop_v2.Windows;

// A trusted device supplies an OS-protected key only for the current issuer
// envelope. Recovery and temporary unlocks never create a device record.
internal sealed class VaultAccess : IDisposable
{
    private readonly object sync = new();
    private byte[]? key;
    private Func<byte[]>? readProtected;
    private Timer? expiry;
    internal bool Remembered { get { lock (sync) return Active() && readProtected is not null; } }

    private T UseKey<T>(Func<byte[], T> operation)
    {
        if (readProtected is null) return operation(key!);
        var temporary = readProtected();
        try
        {
            if (temporary.Length != 32) throw new InvalidDataException();
            return operation(temporary);
        }
        finally { CryptographicOperations.ZeroMemory(temporary); }
    }
    private string? account;
    private long openedAt;
    private TimeSpan lifetime;
    private long generation;
    private bool disposed;

    private bool Active()
    {
        if ((key is not null || readProtected is not null) && Stopwatch.GetElapsedTime(openedAt) >= lifetime) Clear();
        return key is not null || readProtected is not null;
    }

    internal bool Unlocked { get { lock (sync) return Active(); } }

    internal (string Account, long Ticket) Capture()
    {
        lock (sync)
        {
            if (!Active()) throw new OperationCanceledException();
            return (account!, generation);
        }
    }

    internal void Check(long ticket)
    {
        lock (sync)
            if (!Active() || ticket != generation) throw new OperationCanceledException();
    }

    internal ShadowDocument Seal(long ticket, byte[] payload, ShadowDocument? parent, bool privateEdit = false)
    {
        lock (sync)
        {
            Check(ticket);
            var sealedCopy = UseKey(k => ShadowDocument.Seal(k, account!, payload, parent, privateEdit));
            Check(ticket);
            return sealedCopy;
        }
    }

    internal byte[] Open(long ticket, ShadowDocument document, bool sms = false)
    {
        lock (sync)
        {
            Check(ticket);
            var bytes = UseKey(k => document.Open(k, account!, sms));
            try { Check(ticket); return bytes; }
            catch { CryptographicOperations.ZeroMemory(bytes); throw; }
        }
    }

    internal async Task<bool> Unlock(Func<CancellationToken, Task<JsonElement>> read, string password, string secret,
        string? recovery, Func<TimeSpan> remaining, CancellationToken token,
        Func<byte[], byte[]?, Func<byte[]>?>? device = null, bool restore = false)
    {
        long attempt;
        lock (sync)
        {
            ObjectDisposedException.ThrowIf(disposed, this);
            Clear();
            attempt = generation;
        }
        var response = await read(token);
        if (response.GetProperty("vault").ValueKind == JsonValueKind.Null) return false;
        if (restore && (device is null || recovery is not null)) return false;
        var candidate = restore ? null : await Task.Run(() => Unwrap(response, password, secret, recovery), token);
        try
        {
            lock (sync)
            {
                token.ThrowIfCancellationRequested();
                var duration = remaining();
                if (generation != attempt || duration <= TimeSpan.Zero) throw new OperationCanceledException();
                var record = response.GetProperty("vault");
                var accountId = record.GetProperty("accountId").GetString();
                if (!Guid.TryParseExact(accountId, "D", out var id) || id == Guid.Empty || id.ToString("D") != accountId ||
                    record.GetProperty("revision").GetInt32() <= 0) throw new InvalidDataException();
                if (device is not null && recovery is null)
                {
                    var binding = SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new[] {
                        response.GetProperty("salt"), record.GetProperty("accountId"), record.GetProperty("revision"),
                        record.GetProperty("wrappedKey")
                    }));
                    var reader = device(binding, candidate);
                    if (reader is not null)
                    {
                        var probe = reader();
                        try
                        {
                            if (probe.Length != 32 || (candidate is not null && !CryptographicOperations.FixedTimeEquals(probe, candidate)))
                                throw new CryptographicException();
                        }
                        finally { CryptographicOperations.ZeroMemory(probe); }
                    }
                    if (reader is null && restore) return false;
                    readProtected = reader;
                }
                account = accountId;
                openedAt = Stopwatch.GetTimestamp();
                lifetime = readProtected is not null || duration < TimeSpan.FromMinutes(5) ? duration : TimeSpan.FromMinutes(5);
                expiry = ExpireAfter(attempt, lifetime);
                if (readProtected is null) { key = candidate; candidate = null; }
                return true;
            }
        }
        finally { if (candidate is not null) CryptographicOperations.ZeroMemory(candidate); }
    }

    // Keep the long-lived timer out of the closure holding the unlock inputs.
    private Timer ExpireAfter(long attempt, TimeSpan remaining)
    {
        return new Timer(_ =>
        {
            lock (sync)
            {
                if (generation == attempt) Clear();
            }
        }, null, remaining, Timeout.InfiniteTimeSpan);
    }

    internal static byte[] Unwrap(JsonElement response, string password, string secret, string? recovery)
    {
        var record = response.GetProperty("vault");
        var account = record.GetProperty("accountId").GetString();
        var revision = record.GetProperty("revision").GetInt32();
        if (!Guid.TryParseExact(account, "D", out var id) || id == Guid.Empty || account != id.ToString("D") || revision < 1)
            throw new InvalidDataException();
        byte[] wrapping;
        if (recovery is null)
        {
            var keys = Vault.Derive(password, secret, Vault.Decode(response.GetProperty("salt").GetString() ?? ""));
            CryptographicOperations.ZeroMemory(keys.Authentication);
            wrapping = keys.Unlock;
        }
        else
        {
            if (password.Length != 0 || secret.Length != 0 || recovery.Length != 47 ||
                !recovery.StartsWith("LV1-", StringComparison.Ordinal))
                throw new FormatException();
            wrapping = Vault.Decode(recovery[4..]);
        }
        try
        {
            var context = recovery is null
                ? new Vault.Context("vault-key", account, "credential", 1, revision)
                : new Vault.Context("vault-key", account, "recovery", 1, 1);
            var wire = record.GetProperty(recovery is null ? "wrappedKey" : "recoveryWrappedKey").GetString() ?? "";
            if (wire.Length != 83) throw new InvalidDataException();
            return Vault.Open(wrapping, context, wire);
        }
        finally { CryptographicOperations.ZeroMemory(wrapping); }
    }

    private void Clear()
    {
        generation++;
        expiry?.Dispose();
        expiry = null;
        if (key is not null) CryptographicOperations.ZeroMemory(key);
        key = null;
        readProtected = null;
        account = null;
    }

    internal void LockIfCurrent(long ticket)
    {
        lock (sync) { if (ticket == generation) Clear(); }
    }

    internal void Lock()
    {
        lock (sync) Clear();
    }

    public void Dispose()
    {
        lock (sync)
        {
            disposed = true;
            Clear();
        }
    }
}
