using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;

namespace desktop_v2.Windows;

// An encrypted-only client pins its mode independently of the hub and local cache.
internal sealed class ShadowSync(VaultAccess vault, HttpClient http, string bearer, string directory, bool encryptedOnly = false)
{
    private static readonly string[] Paths = LoadPaths();
    private static string[] LoadPaths()
    {
        using var resource = typeof(ShadowSync).Assembly.GetManifestResourceStream("shadow-paths.json")!;
        return JsonSerializer.Deserialize<string[]>(resource)!;
    }

    private static void ValidateWorkspace(byte[] bytes)
    {
        if (bytes.Length > ShadowDocument.MaxBytes) throw new InvalidDataException();
        using var data = JsonDocument.Parse(bytes);
        if (data.RootElement.GetArrayLength() != Paths.Length) throw new InvalidDataException();
        var index = 0;
        foreach (var row in data.RootElement.EnumerateArray())
        {
            if (row.GetArrayLength() != 2 || row[0].GetString() != Paths[index++]) throw new InvalidDataException();
            if (row[1].GetString() is { } text) JsonDocument.Parse(text).Dispose();
        }
    }

    private async Task<byte[]> Request(string path, ShadowDocument? body, long ticket, CancellationToken token)
    {
        vault.Check(ticket);
        using var request = new HttpRequestMessage(body is null ? HttpMethod.Get : HttpMethod.Post, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
        if (body is not null) request.Content = JsonContent.Create(body, options: ShadowDocument.Json);
        using var response = await http.SendAsync(request, token).ConfigureAwait(false);
        if (response.StatusCode == System.Net.HttpStatusCode.Unauthorized) vault.LockIfCurrent(ticket);
        response.EnsureSuccessStatusCode();
        if (path == "shadow" && body is null)
            Importing = response.Headers.Contains("X-Life-Vault-Import");
        vault.Check(ticket);
        return await response.Content.ReadAsByteArrayAsync(token).ConfigureAwait(false);
    }

    private static void Save(string file, ShadowDocument value, bool replace)
    {
        var temp = file + "." + Guid.NewGuid().ToString("N");
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(stream, value, ShadowDocument.Json);
                stream.Flush(true);
            }
            File.Move(temp, file, replace);
        }
        finally { File.Delete(temp); }
    }

    private static ShadowDocument Read(string file)
    {
        if (new FileInfo(file).Length > 6 * 1024 * 1024) throw new InvalidDataException();
        return JsonSerializer.Deserialize<ShadowDocument>(File.ReadAllBytes(file), ShadowDocument.Json) ?? throw new InvalidDataException();
    }

    internal sealed record Observation(string Message, DateTimeOffset Timestamp, DateOnly Date,
        bool Credited, long AmountMinor, long BalanceMinor, bool ViaBalanceRefresh = false);

    private sealed record Electricity(string Kind, string Sender, string Message, DateTimeOffset Timestamp);

    internal async Task<(int Count, long? Latest)> ReadReceipts(CancellationToken token)
    {
        var (_, ticket) = vault.Capture();
        var seen = new HashSet<string>();
        var inbox = Spend?.Inbox ?? [];
        Observation? latest = null;
        var after = 0;
        while (true)
        {
            var result = await Request("shadow-sms?after=" + after, null, ticket, token).ConfigureAwait(false);
            using var page = JsonDocument.Parse(result);
            var rows = page.RootElement.GetProperty("records");
            if (rows.GetArrayLength() > 16) throw new InvalidDataException();
            foreach (var row in rows.EnumerateArray())
            {
                var entry = row.Deserialize<ShadowDocument>(ShadowDocument.Json) ?? throw new InvalidDataException();
                if (seen.Count < inbox.Length && inbox[seen.Count] != entry.Digest()) throw new InvalidDataException();
                if (!seen.Add(entry.OperationId)) throw new InvalidDataException();
                var bytes = vault.Open(ticket, entry, sms: true);
                try
                {
                    using var payload = JsonDocument.Parse(bytes);
                    if (payload.RootElement.TryGetProperty("kind", out _))
                    {
                        var reading = payload.RootElement.Deserialize<Electricity>(ShadowDocument.Json);
                        if (reading is not { Kind: "electricity", Sender: "137004", Message.Length: > 0 and <= 4096 } ||
                            !reading.Message.StartsWith("KOD:", StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException();
                        // Utility readings count toward the authenticated inbox prefix,
                        // but never participate in the bank balance ordering.
                        continue;
                    }
                    var receipt = payload.RootElement.Deserialize<Observation>(ShadowDocument.Json) ?? throw new InvalidDataException();
                    if (receipt.AmountMinor is <= 0 or > 9_007_199_254_740_991 ||
                        receipt.BalanceMinor is < 0 or > 9_007_199_254_740_991 || receipt.Message.Length is < 1 or > 4096)
                        throw new InvalidDataException();
                    if (latest is null || receipt.Date > latest.Date ||
                        (receipt.Date == latest.Date && receipt.Timestamp >= latest.Timestamp)) latest = receipt;
                }
                finally { CryptographicOperations.ZeroMemory(bytes); }
            }
            var next = page.RootElement.GetProperty("next");
            if (next.ValueKind == JsonValueKind.Null) break;
            if (rows.GetArrayLength() != 16 || next.GetInt32() <= after) throw new InvalidDataException();
            after = next.GetInt32();
        }
        vault.Check(ticket);
        if (seen.Count < inbox.Length) throw new InvalidDataException();
        return (seen.Count, latest?.BalanceMinor);
    }

    internal Life.Core.Snapshot? Dashboard { get; private set; }
    internal ShadowSpend.View? Spend { get; private set; }
    internal bool IsPrivate { get; private set; }
    internal bool HasPending { get; private set; }
    internal bool Importing { get; private set; }

    internal async Task<int> Run(CancellationToken token, bool refreshOnly = false, ShadowSpend.Edit? edit = null)
    {
        var (account, ticket) = vault.Capture();
        Directory.CreateDirectory(directory);
        var prefix = Path.Combine(directory, account);
        using var guard = new FileStream(prefix + ".lock", FileMode.OpenOrCreate, FileAccess.Write, FileShare.None);
        var pending = prefix + ".pending";
        var cache = prefix + ".snapshot";
        var privateOnly = encryptedOnly;
        async Task<ShadowDocument?> Fetch(string query = "")
        {
            var result = await Request("shadow" + query, null, ticket, token).ConfigureAwait(false);
            using var doc = JsonDocument.Parse(result);
            var head = doc.RootElement.GetProperty("head").Deserialize<ShadowDocument>(ShadowDocument.Json);
            var declared = doc.RootElement.TryGetProperty("privateOnly", out var mode) && mode.GetBoolean();
            if (encryptedOnly && !declared) throw new InvalidDataException();
            if (query == "") privateOnly = declared;
            if (privateOnly && head is not null && !head.IsPrivate()) throw new InvalidDataException();
            if (head is not null) Verify(head);
            return head;
        }
        void Verify(ShadowDocument head, byte[]? expected = null)
        {
            if (encryptedOnly && !head.IsPrivate()) throw new InvalidDataException();
            var bytes = vault.Open(ticket, head);
            try
            {
                ValidateWorkspace(bytes);
                if (expected is not null && !expected.AsSpan().SequenceEqual(bytes)) throw new InvalidDataException();
            }
            finally { CryptographicOperations.ZeroMemory(bytes); }
        }
        int Describe(ShadowDocument? head)
        {
            vault.Check(ticket);
            HasPending = File.Exists(pending);
            IsPrivate = head?.IsPrivate() == true;
            Dashboard = null;
            Spend = null;
            if (head is null) return 0;
            if (encryptedOnly && !head.IsPrivate()) throw new InvalidDataException();
            var bytes = vault.Open(ticket, head);
            try
            {
                Spend = ShadowSpend.Describe(bytes);
                if (encryptedOnly && IsPrivate && !Importing && Spend is not null)
                    Dashboard = PrivateSnapshot.Project(bytes, DateTimeOffset.UtcNow);
            }
            finally { CryptographicOperations.ZeroMemory(bytes); }
            vault.Check(ticket);
            return head.Revision;
        }
        async Task Commit(ShadowDocument candidate)
        {
            Verify(candidate);
            var result = await Request("shadow", candidate, ticket, token).ConfigureAwait(false);
            using var receipt = JsonDocument.Parse(result);
            if (receipt.RootElement.GetProperty("digest").GetString() != candidate.Digest() ||
                receipt.RootElement.GetProperty("revision").GetInt32() != candidate.Revision) throw new InvalidDataException();
            var stored = await Fetch("?revision=" + candidate.Revision).ConfigureAwait(false);
            if (stored?.Digest() != candidate.Digest()) throw new InvalidDataException();
            vault.Check(ticket);
            Save(cache, candidate, true);
            File.Delete(pending);
        }

        var pinned = File.Exists(cache) ? Read(cache) : null;
        if (pinned is not null) Verify(pinned);
        // An explicit edit uses the verified local revision and is durable even
        // if the first network request fails. Never replay it as a second edit.
        if (edit is not null)
        {
            if (refreshOnly || pinned is null || pinned.Revision != edit.Revision || File.Exists(pending))
                throw new InvalidOperationException();
            var original = vault.Open(ticket, pinned);
            try
            {
                var changed = ShadowSpend.Add(original, edit, DateTimeOffset.UtcNow);
                try
                {
                    var candidate = vault.Seal(ticket, changed, pinned, privateEdit: true);
                    Verify(candidate, changed);
                    vault.Check(ticket);
                    Save(pending, candidate, false);
                    await Commit(candidate).ConfigureAwait(false);
                    return Describe(candidate);
                }
                finally { CryptographicOperations.ZeroMemory(changed); }
            }
            finally { CryptographicOperations.ZeroMemory(original); }
        }
        if (!refreshOnly && File.Exists(pending) && encryptedOnly)
        {
            // The browser owns revision one during cutover. Keep any local pending edit intact.
            await Fetch().ConfigureAwait(false);
            if (Importing) return Describe(pinned);
        }
        if (!refreshOnly && File.Exists(pending))
        {
            var retry = Read(pending);
            if (pinned?.IsPrivate() == true && !retry.IsPrivate()) throw new InvalidDataException();
            if (retry.Digest() != pinned?.Digest() &&
                (retry.Revision != (pinned?.Revision ?? 0) + 1 || retry.Previous != pinned?.Digest())) throw new InvalidDataException();
            await Commit(retry).ConfigureAwait(false);
            pinned = retry;
        }
        var remote = await Fetch().ConfigureAwait(false);
        if (pinned is not null)
        {
            var cursor = remote;
            while (cursor is not null && cursor.Revision > pinned.Revision)
            {
                var prior = cursor.Revision == pinned.Revision + 1 ? pinned :
                    await Fetch("?revision=" + (cursor.Revision - 1)).ConfigureAwait(false);
                if (prior is null || prior.Revision != cursor.Revision - 1 || prior.Digest() != cursor.Previous ||
                    (prior.IsPrivate() && !cursor.IsPrivate()))
                    throw new InvalidDataException();
                cursor = prior;
            }
            if (cursor?.Digest() != pinned.Digest()) throw new InvalidDataException();
        }
        vault.Check(ticket);
        if (refreshOnly && File.Exists(pending)) return Describe(pinned);
        if (remote is not null) Save(cache, remote, true);
        if (Importing || refreshOnly || remote?.IsPrivate() == true) return Describe(remote);
        var source = privateOnly ? ShadowSpend.Empty(Paths, DateTimeOffset.UtcNow)
            : await Request("shadow-source", null, ticket, token).ConfigureAwait(false);
        try
        {
            ValidateWorkspace(source);
            if (remote is not null)
            {
                var bytes = vault.Open(ticket, remote);
                try { if (bytes.AsSpan().SequenceEqual(source)) return Describe(remote); }
                finally { CryptographicOperations.ZeroMemory(bytes); }
            }
            var candidate = vault.Seal(ticket, source, remote, privateEdit: privateOnly);
            Verify(candidate, source);
            Save(pending, candidate, false);
            await Commit(candidate).ConfigureAwait(false);
            return Describe(candidate);
        }
        finally { CryptographicOperations.ZeroMemory(source); }
    }
}
