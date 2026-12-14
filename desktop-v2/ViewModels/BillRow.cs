using System.Globalization;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record BillRow(string Description, string Detail, string Amount, string Date,
    DateOnly? CycleEnd, EditableBill? Editable = null, Bill? Schedule = null, DateOnly? Today = null)
{
    public bool IsPaused => Editable?.Paused == true;
    public bool IsNextCycle => !IsPaused && DueDate > CycleEnd;
    public bool CanEdit => Editable is not null;
    public bool CanRecordPayment => !IsNextCycle && DueDate is not null && Editable is { Paused: false, PaymentDue: not null };
    public string DisplayDate => DaysUntilDue > 0 && DueDate is { } date ? $"{date.Month} сарын {date.Day} -нд" : Date;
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
}
