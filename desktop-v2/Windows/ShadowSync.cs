using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;

namespace desktop_v2.Windows;

// This transport is only constructed by the isolated build, after explicit
// unlock. There is no fallback to document/blob writes or a legacy credential.
internal sealed class ShadowSync(VaultAccess vault, HttpClient http, string bearer, string directory)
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
        if (response.StatusCode == System.Net.HttpStatusCode.Unauthorized) vault.Lock();
        response.EnsureSuccessStatusCode();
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
        bool Credited, long AmountMinor, long BalanceMinor);

    internal async Task<(int Count, long? Latest)> ReadReceipts(CancellationToken token)
    {
        var (_, ticket) = vault.Capture();
        var seen = new HashSet<string>();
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
                if (!seen.Add(entry.OperationId)) throw new InvalidDataException();
                var bytes = vault.Open(ticket, entry, sms: true);
                try
                {
                    var receipt = JsonSerializer.Deserialize<Observation>(bytes, ShadowDocument.Json) ?? throw new InvalidDataException();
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
        return (seen.Count, latest?.BalanceMinor);
    }

    internal async Task<int> Run(CancellationToken token, bool refreshOnly = false)
    {
        var (account, ticket) = vault.Capture();
        Directory.CreateDirectory(directory);
        var prefix = Path.Combine(directory, account);
        using var guard = new FileStream(prefix + ".lock", FileMode.OpenOrCreate, FileAccess.Write, FileShare.None);
        var pending = prefix + ".pending";
        var cache = prefix + ".snapshot";
        async Task<ShadowDocument?> Fetch(string query = "")
        {
            var result = await Request("shadow" + query, null, ticket, token).ConfigureAwait(false);
            using var doc = JsonDocument.Parse(result);
            var head = doc.RootElement.GetProperty("head").Deserialize<ShadowDocument>(ShadowDocument.Json);
            if (head is not null) Verify(head);
            return head;
        }
        void Verify(ShadowDocument head, byte[]? expected = null)
        {
            var bytes = vault.Open(ticket, head);
            try
            {
                ValidateWorkspace(bytes);
                if (expected is not null && !expected.AsSpan().SequenceEqual(bytes)) throw new InvalidDataException();
            }
            finally { CryptographicOperations.ZeroMemory(bytes); }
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
            Save(cache, candidate, true);
            File.Delete(pending);
        }

        var pinned = File.Exists(cache) ? Read(cache) : null;
        if (pinned is not null) Verify(pinned);
        if (!refreshOnly && File.Exists(pending))
        {
            var retry = Read(pending);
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
                if (prior is null || prior.Revision != cursor.Revision - 1 || prior.Digest() != cursor.Previous)
                    throw new InvalidDataException();
                cursor = prior;
            }
            if (cursor?.Digest() != pinned.Digest()) throw new InvalidDataException();
        }
        if (remote is not null && (!refreshOnly || !File.Exists(pending))) Save(cache, remote, true);
        if (refreshOnly) return remote?.Revision ?? 0;
        var source = await Request("shadow-source", null, ticket, token).ConfigureAwait(false);
        try
        {
            ValidateWorkspace(source);
            if (remote is not null)
            {
                var bytes = vault.Open(ticket, remote);
                try { if (bytes.AsSpan().SequenceEqual(source)) return remote.Revision; }
                finally { CryptographicOperations.ZeroMemory(bytes); }
            }
            var candidate = vault.Seal(ticket, source, remote);
            Verify(candidate, source);
            Save(pending, candidate, false);
            await Commit(candidate).ConfigureAwait(false);
            return candidate.Revision;
        }
        finally { CryptographicOperations.ZeroMemory(source); }
    }
}
