using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using desktop_v2.Windows;

internal static class ShadowFixtures
{
    internal static async Task Run(VaultAccess vault, byte[] key, string account)
    {
        var vector = JsonSerializer.Deserialize<ShadowDocument>(File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory,
            "shadow.json")), ShadowDocument.Json)!;
        if (Encoding.UTF8.GetString(vector.Open(Enumerable.Repeat((byte)7, 32).ToArray(),
            "11111111-2222-4333-8444-555555555555")) != "Life · туршилт") throw new Exception("WebCrypto mismatch.");
        var bytes = RandomNumberGenerator.GetBytes(140_000);
        var doc = ShadowDocument.Seal(key, account, bytes, null);
        if (!doc.Open(key, account).SequenceEqual(bytes)) throw new Exception("Multipart mismatch.");
        foreach (var invalid in new[] { doc with { OperationId = Guid.NewGuid().ToString() },
            doc with { Parts = doc.Parts[..2] }, doc with { Parts = [doc.Parts[1], doc.Parts[0], doc.Parts[2]] },
            doc with { Parts = [doc.Parts[0], doc.Parts[0], doc.Parts[2]] }, doc with { Kind = "base" } })
        {
            try { invalid.Open(key, account); throw new Exception("Invalid shadow accepted."); }
            catch (Exception e) when (e is CryptographicException or InvalidDataException) { }
        }
        var directory = Directory.CreateTempSubdirectory().FullName;
        try
        {
            var handler = new Pilot();
            using var http = new HttpClient(handler) { BaseAddress = new Uri("https://localhost:8791/api/security-v2/") };
            var sync = new ShadowSync(vault, http, Guid.NewGuid().ToString(), directory);
            if (await sync.Run(default, refreshOnly: true) != 0 || handler.Writes != 0)
                throw new Exception("A read wrote a shadow.");
            try { await sync.Run(default); throw new Exception("Expected lost reply."); }
            catch (HttpRequestException) { }
            if (!Directory.EnumerateFiles(directory, "*.pending").Any() || await sync.Run(default) != 1 ||
                await sync.Run(default) != 1 || handler.Writes != 2) throw new Exception("Retry/echo failure.");
            foreach (var file in Directory.EnumerateFiles(directory))
                if (File.ReadAllText(file).Contains("fixture-mark")) throw new Exception("Plaintext on disk.");
            ShadowDocument Sms(string date, long balance)
            {
                var id = Guid.NewGuid().ToString();
                var batch = Guid.NewGuid().ToString("N");
                var context = Convert.ToHexStringLower(SHA256.HashData(Encoding.ASCII.GetBytes(
                    $"life-shadow\n1\nsms\ninbox\n{id}\n-\n{batch}\n0\n1")));
                var body = JsonSerializer.SerializeToUtf8Bytes(new { message = "fixture-mark", date,
                    timestamp = "2026-01-03T01:00:00Z", credited = true, amountMinor = 101, balanceMinor = balance });
                var wire = Life.SecurityLab.Vault.Seal(key, new("document", account, context, 1, 1), body);
                return new(1, "sms", "inbox", 1, 1, id, null, batch, [wire]);
            }
            handler.Records = [Sms("2026-01-02", 20002), Sms("2026-01-01", 19901)];
            if (await sync.ReadReceipts(default) != (2, 20002L)) throw new Exception("Late SMS changed the balance.");
            handler.Records[1] = handler.Records[0];
            try { await sync.ReadReceipts(default); throw new Exception("Duplicate receipt accepted."); }
            catch (InvalidDataException) { }
            handler.Head = null;
            try { await sync.Run(default); throw new Exception("Rollback was accepted."); }
            catch (InvalidDataException) { }
            var ticket = vault.Capture().Ticket;
            vault.Lock();
            try { vault.Open(ticket, doc); throw new Exception("Locked record opened."); }
            catch (OperationCanceledException) { }
        }
        finally { Directory.Delete(directory, true); }
    }

    private sealed class Pilot : HttpMessageHandler
    {
        internal int Writes;
        internal ShadowDocument? Head;
        internal ShadowDocument[] Records = [];
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            if (request.Headers.Authorization?.Scheme != "Bearer") throw new Exception("Missing access.");
            object reply;
            if (request.RequestUri!.AbsolutePath.EndsWith("/shadow-source"))
            {
                using var stream = typeof(Pilot).Assembly.GetManifestResourceStream("shadow-paths.json")!;
                reply = JsonSerializer.Deserialize<string[]>(stream)!.Select(path => new[] { path, "{\"fixture-mark\":true}" }).ToArray();
            }
            else if (request.RequestUri.AbsolutePath.EndsWith("/shadow-sms"))
                reply = new { records = Records, next = (int?)null };
            else if (request.Method == HttpMethod.Get) reply = new { head = Head };
            else
            {
                var next = (await request.Content!.ReadFromJsonAsync<ShadowDocument>(ShadowDocument.Json, token))!;
                if (Head is not null && (Head.Digest() != next.Digest() || Head.OperationId != next.OperationId))
                    throw new Exception("Retry changed the operation.");
                Head = next;
                if (++Writes == 1) throw new HttpRequestException();
                reply = new { digest = next.Digest(), revision = next.Revision };
            }
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(reply, options: ShadowDocument.Json) };
        }
    }
}
