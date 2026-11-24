using System.Globalization;

namespace Life.Core;

public sealed record HeaterPeriod(string Start, string End);

public sealed record HeaterSchedule
{
    public string Mode { get; init; } = "daily";
    public HeaterPeriod[]? Periods { get; init; }
    public string? UpdatedAt { get; init; }
    public bool Enabled { get; init; } = true;
    public DateTimeOffset? StartsAt { get; init; }
    public int IntervalMinutes { get; init; } = 180;
    public int OnMinutes { get; init; } = 30;

    internal static readonly TimeZoneInfo CalendarZone = TimeZoneInfo.FindSystemTimeZoneById(LifeConnection.TimeZone);

    public bool SameAs(HeaterSchedule? other) => other is not null
        && Mode == other.Mode && UpdatedAt == other.UpdatedAt && Enabled == other.Enabled
        && StartsAt == other.StartsAt && IntervalMinutes == other.IntervalMinutes && OnMinutes == other.OnMinutes
        && (Periods ?? []).SequenceEqual(other.Periods ?? []);

    public HeaterStatus At(DateTimeOffset now)
    {
        if (!Enabled)
            return new(false, false, "Хуваарь түр зогссон");
        if (Mode == "repeat")
        {
            if (StartsAt is not { } start)
                return new(false, false, "Эхлэх цаг тохируулаагүй");
            if (IntervalMinutes is < 2 or > 10080 || OnMinutes < 1 || OnMinutes >= IntervalMinutes)
                return new(false, false, "Хуваарь боломжгүй");
            return now < start
                ? Scheduled(false)
                : Scheduled((now - start).Ticks % TimeSpan.FromMinutes(IntervalMinutes).Ticks < TimeSpan.FromMinutes(OnMinutes).Ticks);
        }
        if (Mode != "daily")
            return new(false, false, "Хуваарь боломжгүй");

        var local = TimeOnly.FromDateTime(TimeZoneInfo.ConvertTime(now, CalendarZone).DateTime);
        bool valid = false;
        foreach (var period in Periods ?? [])
        {
            if (period is null || !TimeOnly.TryParseExact(period.Start, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var from)
                || !TimeOnly.TryParseExact(period.End, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var to)
                || from == to)
                continue;
            valid = true;
            if (local.IsBetween(from, to))
                return Scheduled(true);
        }
        return valid ? Scheduled(false) : new(false, false, "Халаагуурын ажиллах цаг тохируулаагүй");
    }

    private static HeaterStatus Scheduled(bool on) => new(true, on, on ? "Халаагуур асаалттай" : "Халаагуур унтраалттай");
}

public sealed record HeaterStatus(bool Active, bool On, string Label);
