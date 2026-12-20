using System.IO;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Life.Core;

namespace desktop_v2.Windows;

// Edit only the current purchase list. Keep foreign slots as their original
// JSON strings and leave historical rows and unknown numeric fields intact.
internal static class ShadowSpend
{
    internal sealed record Edit(int Revision, decimal Amount, string Note);
    internal sealed record Week(DateOnly Start, long SpendingMinor, long? Inflow, long? Outflow);
    internal sealed record Purchase(DateOnly Date, decimal Amount);
    internal sealed record View(int Count, bool CanAdd, Week? Report, Week? Manual, string[] Inbox, Purchase? Last);
    private static readonly JsonSerializerOptions Storage = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private static JsonArray? Slot(JsonArray rows, string path) =>
        rows.FirstOrDefault(row => row![0]!.GetValue<string>() == path)?.AsArray();

    private static JsonObject? Read(JsonArray rows, string path) =>
        Slot(rows, path)?[1]?.GetValue<string>() is { } text ? JsonNode.Parse(text) as JsonObject : null;

    private static bool Enabled(JsonObject data) => data["settings"] is JsonObject settings &&
        settings["currency"]?.GetValue<string>() == "MNT" &&
        settings["trackingEnabled"]?.GetValue<bool>() != false;

    internal static View? Describe(byte[] bytes)
    {
        var rows = JsonNode.Parse(bytes)!.AsArray();
        var spend = Read(rows, "spend/data.json");
        var data = spend?["data"] as JsonObject ?? spend;
        if (data?["expenses"] is not JsonArray expenses) return null;
        var summary = Read(rows, "spend/summary.json");
        var inbox = summary?["vaultInbox"]?.Deserialize<string[]>() ?? [];
        static Week? ReadReport(JsonNode? report)
        {
            if (report?["currency"]?.GetValue<string>() != "MNT" ||
                report["period"]?["start"]?.Deserialize<DateOnly>() is not { } start ||
                report["totals"] is not JsonObject totals) return null;
            long? Amount(string name) => totals[name]?.GetValue<long>() is { } value &&
                value is >= 0 and <= 9_007_199_254_740_991 ? value : null;
            return Amount("spending") is { } spending
                ? new(start, spending, Amount("bankInflows"), Amount("bankOutflows")) : null;
        }
        // Both clients prepend new expenses. Avoid showing an amount in the
        // wrong currency when reading an imported workspace.
        Purchase? last = null;
        if (data["settings"]?["currency"]?.GetValue<string>() == "MNT" &&
            expenses.FirstOrDefault() is JsonObject row &&
            row["date"]?.Deserialize<DateOnly>() is { } date &&
            row["amount"]?.GetValue<decimal>() is { } amount)
            last = new(date, amount);
        return new(expenses.Count, Enabled(data), ReadReport(summary?["vaultWeekly"]),
            ReadReport(summary?["vaultManual"]), inbox, last);
    }

    internal static byte[] Empty(string[] paths, DateTimeOffset now)
    {
        using var stream = typeof(ShadowSpend).Assembly.GetManifestResourceStream("empty-spend.json")!;
        var data = JsonNode.Parse(stream)!.AsObject();
        var updatedAt = now.UtcDateTime.ToString("O", System.Globalization.CultureInfo.InvariantCulture);
        data["updatedAt"] = updatedAt;
        data["budget"]!["updatedAt"] = updatedAt;
        var spend = JsonSerializer.Serialize(new { updatedAt, data }, Storage);
        return JsonSerializer.SerializeToUtf8Bytes(paths.Select(path =>
            new[] { path, path == "spend/data.json" ? spend : null }), Storage);
    }

    internal static byte[] Add(byte[] bytes, Edit edit, DateTimeOffset now)
    {
        if (edit.Amount is <= 0 or > 90_071_992_547_409.91m || decimal.Round(edit.Amount, 2) != edit.Amount ||
            (long)Math.Round((double)edit.Amount * 100, MidpointRounding.AwayFromZero) != edit.Amount * 100 ||
            edit.Note.Length > 1000)
            throw new InvalidDataException();
        var rows = JsonNode.Parse(bytes)!.AsArray();
        var envelope = Read(rows, "spend/data.json") ?? throw new InvalidDataException();
        var data = envelope.ContainsKey("data") ? envelope["data"] as JsonObject : envelope;
        if (data is null || !Enabled(data) || data["expenses"] is not JsonArray expenses)
            throw new InvalidDataException();
        var date = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(now, LifeConnection.TimeZone).Date);
        var stamp = now.UtcDateTime.ToString("O", System.Globalization.CultureInfo.InvariantCulture);
        expenses.Insert(0, JsonSerializer.SerializeToNode(new
        {
            id = Guid.NewGuid().ToString("N"), amount = edit.Amount, category = "other",
            note = edit.Note.Trim(), date, createdAt = stamp
        }));
        data["updatedAt"] = stamp;
        envelope["updatedAt"] = stamp;
        Slot(rows, "spend/data.json")![1] = envelope.ToJsonString(Storage);
        return JsonSerializer.SerializeToUtf8Bytes(rows, Storage);
    }
}
