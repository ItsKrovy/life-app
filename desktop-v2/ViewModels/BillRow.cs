using System.Globalization;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record BillRow(string Description, string Detail, string Amount, string Date,
    DateOnly? CycleEnd, EditableBill? Editable = null, Bill? Schedule = null)
{
    public bool IsPaused => Editable?.Paused == true;
    public bool IsNextCycle => !IsPaused && DueDate > CycleEnd;
    public bool CanEdit => Editable is not null;
    public bool CanRecordPayment => !IsNextCycle && DueDate is not null && Editable is { Paused: false, PaymentDue: not null };
    public string ServicePeriod => Schedule is { PeriodStart: { } start, PeriodEnd: { } end }
        ? FormattableString.Invariant($"{start:yy'/'MM'/'dd} - {end:yy'/'MM'/'dd}") : "";

    public string DiscountNote
    {
        get
        {
            if (Schedule is not { Discount: { } discount } schedule || ParseDueDate(schedule.NextDue) is not { } due)
                return "";
            if (due < discount.StartsOn)
                return FormattableString.Invariant($"{discount.Percent:0.##}% хямдрал · {discount.StartsOn:yyyy-MM-dd} - {discount.EndsOn:yyyy-MM-dd}");
            if (due >= discount.EndsOn)
                return FormattableString.Invariant($"Хямдрал дууссан {discount.EndsOn:yyyy-MM-dd} · үндсэн үнэ сэргээгдсэн");
            return schedule.OriginalAmount is { } amount
                ? FormattableString.Invariant($"{discount.Percent:0.##}% хямдралтай · үндсэн үнэ = {amount:#,##0.##}{schedule.OriginalCurrency ?? "MNT"}")
                : FormattableString.Invariant($"{discount.Percent:0.##}% хямдралтай");
        }
    }

    private DateOnly? DueDate { get; } = ParseDueDate(Date);

    internal static DateOnly? ParseDueDate(string date) => DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture,
        DateTimeStyles.None, out var due) ? due : null;
}
