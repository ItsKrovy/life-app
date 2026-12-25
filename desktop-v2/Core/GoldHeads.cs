namespace Life.Core;

public sealed record GoldHeadChange(string OperationId, string? ExpectedId, int? Total);

public sealed record GoldHeadReport(int Total, int Cost, int Net, int Days, double? Daily, GoldHeadTarget Fresh,
    GoldHeadMilestone[] Milestones, GoldHeadTarget[] Commanders, GoldHeadEntry[] History)
{
    public string Stock => History.Length == 0 ? "Нөөцөө бүртгэнэ үү" : $"{Total:N0} алтан баримал";
    public string Pace => Daily is { } rate
        ? $"{Days} хоногт {Net:+#,#;-#,#;0}  ·  Өдөрт дунджаар {rate:+0.##;-0.##;0}"
        : "Өөр өөр өдөр нөөцөө бүртгэвэл өдрийн дундаж өөрчлөлт харагдана.";
    public bool HasHistory => History.Length > 0;
    public bool HasCommanders => Commanders.Length > 0;
}

public sealed record GoldHeadTarget(string Skills, int Invested, int Remaining, int Missing, int Surplus,
    double Percent, int Affordable, int? Next, int? EtaDays, string? Eta, string? Name = null)
{
    public string Heading => $"{Name ?? "Шинэ жанжин"}  ·  {Skills}";
    public string Summary => Remaining == 0 ? "Expertise"
        : Missing > 0 ? $"{Percent:0.#}%  ·  {Remaining - Missing} / {Remaining}  ·  {Missing} дутуу"
        : $"100%  ·  Бэлэн  ·  {Surplus:N0} үлдэнэ";
    public string Detail => $"Зарцуулсан {Invested}  ·  Одоо {Affordable} удаа ахиулна"
        + (Next is { } next ? $"  ·  Дахин нэг ахиулахад {next} дутуу" : "")
        + (Eta is not null ? $"  ·  Тооцоолсон огноо {Eta} ({EtaDays} хоног)" : "");
}

public sealed record GoldHeadMilestone(int Upgrades, int Cost, int Missing)
{
    public string Label => $"{Upgrades} түвшин · {Cost}";
    public string Status => Missing > 0 ? $"{Missing} дутуу" : "Бэлэн";
}

public sealed record GoldHeadEntry(string Id, long RecordedAt, int Total, int? Change)
{
    private static readonly TimeZoneInfo Zone = TimeZoneInfo.FindSystemTimeZoneById(LifeConnection.TimeZone);
    public string Timestamp => TimeZoneInfo.ConvertTime(DateTimeOffset.FromUnixTimeMilliseconds(RecordedAt), Zone).ToString("yyyy-MM-dd HH:mm");
    public string Delta => Change is { } value ? $"{value:+#,#;-#,#;0}" : "Эхлэл";
}
