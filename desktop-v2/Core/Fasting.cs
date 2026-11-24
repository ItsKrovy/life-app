using System.Text.Json;

namespace Life.Core;

public sealed record FastingSession(string Id, DateTimeOffset StartedAt, DateTimeOffset? EndedAt,
    long? PlannedDurationSeconds, bool RemindersMuted)
{
    public long ElapsedSeconds(DateTimeOffset now) => Math.Max(0, (long)((EndedAt ?? now) - StartedAt).TotalSeconds);
}

public sealed record FastingReminder(string Id, DateTimeOffset At);

public sealed record FastingSettings
{
    public bool GoalReminder { get; init; } = true;
    public bool MilestoneReminders { get; init; }
    public bool CheckInReminders { get; init; }
    public string QuietStart { get; init; } = "22:00";
    public string QuietEnd { get; init; } = "08:00";
    public bool LockScreenDetails { get; init; }
}

public sealed record FastingSnapshot(FastingSession? Active, DateTimeOffset ServerTime,
    FastingSettings? Settings, FastingReminder? FutureReminder);

public sealed class FastingTracker
{
    private static readonly (string Id, int Minute)[] Timeline = ReadTimeline();
    private readonly IdHistory delivered;
    private string? signature;
    private DateTimeOffset observedAt;

    public FastingTracker(IEnumerable<string> deliveredIds) => delivered = new(2000, deliveredIds);

    public string[] Delivered => delivered.Values;

    public static string? GuideAt(long elapsedSeconds) =>
        Timeline.LastOrDefault(card => elapsedSeconds >= card.Minute * 60L).Id;

    private static (string, int)[] ReadTimeline()
    {
        using var stream = typeof(FastingTracker).Assembly.GetManifestResourceStream("fasting-catalog.json")!;
        using var catalog = JsonDocument.Parse(stream);
        var cards = catalog.RootElement.GetProperty("cards").EnumerateArray().ToDictionary(
            card => card.GetProperty("id").GetString()!,
            card => card.GetProperty("deliveryCheckpointMinutes").GetInt32());
        return catalog.RootElement.GetProperty("timelineIds").EnumerateArray()
            .Select(id => (id.GetString()!, cards[id.GetString()!])).ToArray();
    }

    public void Reconcile(FastingSnapshot? snapshot, DateTimeOffset now)
    {
        var active = snapshot?.Active;
        var next = active is null ? "" : FormattableString.Invariant(
            $"{active.Id}:{active.StartedAt:O}:{active.PlannedDurationSeconds}");
        if (next != signature)
        {
            signature = next;
            observedAt = now;
        }
    }

    public Alert? Tick(FastingSnapshot snapshot, DateTimeOffset now, TimeOnly localTime, out bool changed)
    {
        var prompts = new List<(string Key, DateTimeOffset At, string Title, bool IsGoal)>();
        var settings = snapshot.Settings ?? new();
        if (snapshot.Active is { RemindersMuted: false, EndedAt: null } active)
        {
            var elapsed = active.ElapsedSeconds(now);
            if (settings.GoalReminder && active.PlannedDurationSeconds is > 0 and <= 86400000)
                prompts.Add(($"{signature}:goal", active.StartedAt.AddSeconds(active.PlannedDurationSeconds.Value),
                    "Төлөвлөсөн хугацаа боллоо", true));
            if (settings.MilestoneReminders)
            {
                var checkpoint = Timeline.LastOrDefault(card => elapsed >= card.Minute * 60L).Minute;
                if (checkpoint > 0)
                    prompts.Add(($"{signature}:reading-{checkpoint}", active.StartedAt.AddMinutes(checkpoint),
                        "Унших материал бэлэн байна", false));
            }
            if (settings.CheckInReminders && elapsed >= 14400)
            {
                var count = elapsed / 14400;
                prompts.Add(($"{signature}:check-{count}", active.StartedAt.AddSeconds(count * 14400),
                    "Мацгийн явцаа шалгаарай", false));
            }
        }
        if (snapshot.FutureReminder is { } plan)
            prompts.Add(($"planned:{plan.Id}", plan.At, "Төлөвлөсөн сануулгын цаг боллоо", false));

        var quiet = TimeOnly.TryParseExact(settings.QuietStart, "HH:mm", out var start)
            && TimeOnly.TryParseExact(settings.QuietEnd, "HH:mm", out var end) && localTime.IsBetween(start, end);
        changed = false;
        Alert? alert = null;
        foreach (var prompt in prompts)
        {
            if (prompt.At > now || !delivered.Add(prompt.Key))
                continue;
            changed = true;
            if (prompt.At >= observedAt && !quiet && alert is null
                && (prompt.IsGoal || now - prompt.At < TimeSpan.FromMinutes(2)))
                alert = new(AlertKind.Fasting, prompt.Title,
                    settings.LockScreenDetails ? "Бэлэн болсон үедээ мацгийн хэсгээ нээнэ үү." : "Бэлэн болсон үедээ Life-ийг нээнэ үү.");
        }
        return alert;
    }
}
