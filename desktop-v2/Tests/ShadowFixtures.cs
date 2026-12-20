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
        var privateVector = JsonSerializer.Deserialize<ShadowDocument>(File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory,
            "shadow-private.json")), ShadowDocument.Json)!;
        if (!privateVector.IsPrivate() || Encoding.UTF8.GetString(privateVector.Open(Enumerable.Repeat((byte)7, 32).ToArray(),
            "11111111-2222-4333-8444-555555555555")) != "Life · private") throw new Exception("Private WebCrypto mismatch.");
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
            var strict = new ShadowSync(vault, http, Guid.NewGuid().ToString(), directory, true);
            try { await strict.Run(default); throw new Exception("Encrypted client accepted a legacy hub."); }
            catch (InvalidDataException) { }
            if (handler.SourceReads != 0 || handler.Writes != 0) throw new Exception("Unexpected fallback.");
            var sync = new ShadowSync(vault, http, Guid.NewGuid().ToString(), directory);
            if (await sync.Run(default, refreshOnly: true) != 0 || handler.Writes != 0)
                throw new Exception("A read wrote a shadow.");
            try { await sync.Run(default); throw new Exception("Expected lost reply."); }
            catch (HttpRequestException) { }
            if (!Directory.EnumerateFiles(directory, "*.pending").Any() || await sync.Run(default) != 1 ||
                await sync.Run(default) != 1 || handler.Writes != 2) throw new Exception("Retry/echo failure.");
            foreach (var file in Directory.EnumerateFiles(directory))
                if (File.ReadAllText(file).Contains("fixture-mark")) throw new Exception("Plaintext on disk.");
            ShadowDocument Sms(string date, long balance, string? utilitySender = null)
            {
                var id = Guid.NewGuid().ToString();
                var batch = Guid.NewGuid().ToString("N");
                var context = Convert.ToHexStringLower(SHA256.HashData(Encoding.ASCII.GetBytes(
                    $"life-shadow\n1\nsms\ninbox\n{id}\n-\n{batch}\n0\n1")));
                var body = utilitySender is not null ? JsonSerializer.SerializeToUtf8Bytes(new {
                    kind = "electricity", sender = utilitySender, message = "KOD: 000,uldegdel: 80MNT baina.",
                    timestamp = "2026-01-04T01:00:00Z"
                }) : JsonSerializer.SerializeToUtf8Bytes(new { message = "fixture-mark", date,
                    timestamp = "2026-01-03T01:00:00Z", credited = true, amountMinor = 101, balanceMinor = balance, viaBalanceRefresh = true });
                var wire = Life.SecurityLab.Vault.Seal(key, new("document", account, context, 1, 1), body);
                return new(1, "sms", "inbox", 1, 1, id, null, batch, [wire]);
            }
            handler.Records = [Sms("2026-01-02", 20002), Sms("2026-01-01", 19901)];
            if (await sync.ReadReceipts(default) != (2, 20002L)) throw new Exception("Late SMS changed the balance.");
            handler.Records[1] = Sms("", 0, "137004");
            if (await sync.ReadReceipts(default) != (2, 20002L)) throw new Exception("Utility amount counted as a bank balance.");
            handler.Records[1] = Sms("", 0, "fixture-invalid");
            try { await sync.ReadReceipts(default); throw new Exception("Wrong utility sender accepted."); }
            catch (InvalidDataException) { }
            handler.Records[1] = handler.Records[0];
            try { await sync.ReadReceipts(default); throw new Exception("Duplicate receipt accepted."); }
            catch (InvalidDataException) { }
            if (sync.Spend is not { CanAdd: true, Count: 0, Report: { SpendingMinor: 4202, Inflow: 10000, Outflow: 2000 }, Manual.SpendingMinor: 50 })
                throw new Exception("Encrypted report unavailable.");
            var reads = handler.SourceReads;
            handler.LoseEditReply = true;
            try { await sync.Run(default, edit: new(1, 42.02m, "fixture-private-note")); throw new Exception("Expected lost edit reply."); }
            catch (HttpRequestException) { }
            var edited = handler.Head!;
            if (!edited.IsPrivate() || edited.Revision != 2 || !File.Exists(Path.Combine(directory, account + ".pending")))
                throw new Exception("Missing durable encrypted expense.");
            if (await sync.Run(default, true) != 1 || !sync.HasPending) throw new Exception("Refresh discarded the base.");
            try { await sync.Run(default, edit: new(1, 9, "")); throw new Exception("Overwrote pending edit."); }
            catch (InvalidOperationException) { }
            if (await sync.Run(default) != 2 || await sync.Run(default) != 2 || handler.Writes != 4 ||
                sync.Spend is not { Count: 1, Last.Amount: 42.02m } || handler.SourceReads != reads || handler.Head!.Digest() != edited.Digest())
                throw new Exception("Private edit replayed or replaced from plaintext.");
            var rows = JsonSerializer.Deserialize<string[][]>(edited.Open(key, account))!;
            var spend = rows.Single(row => row[0] == "spend/data.json")[1];
            using var saved = JsonDocument.Parse(spend);
            var expense = saved.RootElement.GetProperty("data").GetProperty("expenses")[0];
            if (expense.GetProperty("amount").GetDecimal() != 42.02m ||
                expense.GetProperty("note").GetString() != "fixture-private-note" || !spend.Contains("9007199254740993123"))
                throw new Exception("Lost expense or unknown field.");
            foreach (var file in Directory.EnumerateFiles(directory))
                if (File.ReadAllText(file).Contains("fixture-private-note")) throw new Exception("Plaintext expense on disk.");
            try { await sync.Run(default, edit: new(2, 0.001m, "")); throw new Exception("Invalid expense accepted."); }
            catch (InvalidDataException) { }
            try { (edited with { RecordId = "life" }).Open(key, account); throw new Exception("Edit mode changed."); }
            catch (CryptographicException) { }
            var summaryRow = rows.Single(row => row[0] == "spend/summary.json");
            summaryRow[1] = JsonSerializer.Serialize(new { vaultInbox = new[] { handler.Records[0].Digest() } });
            handler.Head = ShadowDocument.Seal(key, account, JsonSerializer.SerializeToUtf8Bytes(rows), edited);
            if (await sync.Run(default, true) != 3) throw new Exception("Missing saved inbox.");
            handler.Records = [handler.Records[0]];
            if (await sync.ReadReceipts(default) != (1, 20002L)) throw new Exception("Invalid receipt prefix.");
            handler.Records = [];
            try { await sync.ReadReceipts(default); throw new Exception("Omitted receipt accepted."); }
            catch (InvalidDataException) { }
            handler.Records = [Sms("2026-01-03", 30000)];
            try { await sync.ReadReceipts(default); throw new Exception("Reordered inbox accepted."); }
            catch (InvalidDataException) { }
            using (var clean = new HttpClient(new Pilot { PrivateOnly = true, Writes = 1 })
                { BaseAddress = http.BaseAddress })
            {
                var blank = new ShadowSync(vault, clean, Guid.NewGuid().ToString(), Path.Combine(directory, "private"), true);
                if (await blank.Run(default, true) != 0 || await blank.Run(default) != 1 || !blank.IsPrivate ||
                    blank.Spend is not { Count: 0, CanAdd: true } ||
                    await blank.Run(default, edit: new(1, 1.25m, "test")) != 2 || blank.Spend.Count != 1)
                    throw new Exception("A private ledger must start without a source import.");
                if (blank.Dashboard?.Spend is not { TodayTotal: 1.25m, Transactions: [{ Amount: 1.25m, Note: "test" }] })
                    throw new Exception("Private dashboard lost the verified expense.");
            }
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
        internal int Writes, SourceReads;
        internal bool LoseEditReply, PrivateOnly;
        internal ShadowDocument? Head;
        internal ShadowDocument[] Records = [];
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
        {
            if (request.Headers.Authorization?.Scheme != "Bearer") throw new Exception("Missing access.");
            object reply;
            if (request.RequestUri!.AbsolutePath.EndsWith("/shadow-source"))
            {
                using var stream = typeof(Pilot).Assembly.GetManifestResourceStream("shadow-paths.json")!;
                if (PrivateOnly) throw new Exception("Read the legacy source during a private start.");
                SourceReads++;
                reply = JsonSerializer.Deserialize<string[]>(stream)!.Select(path => new[] { path, path switch
                {
                    "spend/data.json" => """{"data":{"expenses":[],"settings":{"currency":"MNT"},"unknown":9007199254740993123}}""",
                    "spend/summary.json" => """{"vaultWeekly":{"currency":"MNT","period":{"start":"2026-01-05"},"totals":{"spending":4202,"bankInflows":10000,"bankOutflows":2000}},"vaultManual":{"currency":"MNT","period":{"start":"2026-01-02"},"totals":{"spending":50}}}""",
                    _ => """{"fixture-mark":true}"""
                } }).ToArray();
            }
            else if (request.RequestUri.AbsolutePath.EndsWith("/shadow-sms"))
                reply = new { records = Records, next = (int?)null };
            else if (request.Method == HttpMethod.Get) reply = new { head = Head, privateOnly = PrivateOnly };
            else
            {
                var next = (await request.Content!.ReadFromJsonAsync<ShadowDocument>(ShadowDocument.Json, token))!;
                if (Head is not null && next.Revision == Head.Revision && (Head.Digest() != next.Digest() || Head.OperationId != next.OperationId))
                    throw new Exception("Retry changed the operation.");
                Head = next;
                if (++Writes == 1 || LoseEditReply) { LoseEditReply = false; throw new HttpRequestException(); }
                reply = new { digest = next.Digest(), revision = next.Revision };
            }
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(reply, options: ShadowDocument.Json) };
        }
    }
}
