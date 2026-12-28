using System.Globalization;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record BillRow(string Description, string Detail, string Amount, string Date,
    DateOnly? CycleEnd, EditableBill? Editable = null, Bill? Schedule = null, DateOnly? Today = null)
{
    public bool IsPaused => Editable?.Paused == true;
    public bool IsNextCycle => !IsPaused && DueDate > CycleEnd;
    public bool CanEdit => Editable is not null;
    public bool IsHourly => Editable?.Fields.Frequency == "hourly";
    // The next refill estimate may already reflect the expense being linked.
    public bool CanRecordPayment => Editable is { Paused: false, PaymentDue: { } due } &&
        ParseDueDate(due) is not null && (IsHourly || (!IsNextCycle && DueDate is not null));
    public string DisplayDate => DueDate?.ToString("yyyy'/'M'/'d", CultureInfo.InvariantCulture) ?? Date;
    public string Deadline => DaysUntilDue > 0 ? $"Эцсийн хугацаа {DaysUntilDue} хоногийн дараа" : "";

    public string ServicePeriod => Schedule is { PeriodStart: { } start, PeriodEnd: { } end }
        ? FormattableString.Invariant($"{start:yy'/'MM'/'dd} - {end:yy'/'MM'/'dd}") : "";

    public string DiscountNote
    {
        get
        {
            if (Schedule is not { Discount: { } discount } schedule || DueDate is not { } due)
                return "";
            if (discount.EndsOn is { } end && due >= end)
                return $"Хямдрал {end.Month} сарын {end.Day} нд дууссан · үндсэн үнэ сэргээгдсэн";
            if (discount.Percent is not { } percent)
                return "";
            if (discount.StartsOn is { } start && due < start)
                return FormattableString.Invariant($"{percent:0.##}% хямдрал · {start:yyyy-MM-dd} - {discount.EndsOn:yyyy-MM-dd}");
            return schedule.OriginalAmount is { } amount
                ? FormattableString.Invariant($"{percent:0.##}% хямдралтай · үндсэн үнэ = {amount:#,##0.##}{schedule.OriginalCurrency ?? "MNT"}")
                : FormattableString.Invariant($"{percent:0.##}% хямдралтай");
        }
    }

    private DateOnly? DueDate { get; } = ParseDueDate(Date);
    private int DaysUntilDue => !IsPaused && Today is { } today && DueDate is { } date ? date.DayNumber - today.DayNumber : 0;

    internal static DateOnly? ParseDueDate(string? date) => DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture,
        DateTimeStyles.None, out var due) ? due : null;

    internal static IEnumerable<BillRow> HourlyRows(Bills? bills, DateOnly? cycleEnd, Func<decimal?, string, string> money)
    {
        var editable = (bills?.Editing?.HourlyItems ?? [])
            .Where(item => item?.Fields is { Frequency: "hourly", HourlyCredit: not null });
        var active = editable.Where(item => !item.Paused).ToLookup(item => item.Id);
        foreach (var forecast in bills?.HourlyForecasts ?? [])
        {
            if (forecast is null) continue;
            var time = TimeZoneInfo.ConvertTimeBySystemTimeZoneId(forecast.EstimatedAt, LifeConnection.TimeZone);
            yield return new(forecast.Name, FormattableString.Invariant($"Hourly · Дараагийн төлбөрийн хугацаа · {time:HH:mm}"),
                money(forecast.Amount, forecast.Currency), forecast.NextDue, cycleEnd, active[forecast.Id].FirstOrDefault());
        }
        // A paid refill has no forecast until a newer service balance is known.
        var forecastIds = (bills?.HourlyForecasts ?? []).OfType<HourlyBillForecast>().Select(item => item.Id).ToHashSet();
        foreach (var item in editable.Where(item => item.Paused || !forecastIds.Contains(item.Id)))
        {
            var fields = item.Fields;
            yield return new(fields.Name, item.Paused ? "Hourly" : "Hourly · Төлсөн. Үйлчилгээний үлдэгдлээ шинэчилнэ үү.",
                money(fields.Amount, fields.Currency),
                item.Paused ? fields.NextDue.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) : "—", cycleEnd, item);
        }
    }
}
