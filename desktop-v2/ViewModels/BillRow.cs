using System.Globalization;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record BillRow(string Description, string Detail, string Amount, string Date,
    DateOnly? CycleEnd, EditableBill? Editable = null, DateOnly? Today = null, BillDiscount? Discount = null)
{
    public bool IsPaused => Editable?.Paused == true;
    public bool IsNextCycle => !IsPaused && DueDate > CycleEnd;
    public bool CanEdit => Editable is not null;
    public bool CanRecordPayment => !IsNextCycle && DueDate is not null && Editable is { Paused: false, PaymentDue: not null };
    public string DisplayDate => DaysUntilDue > 0 && DueDate is { } date ? $"{date.Month} сарын {date.Day} -нд" : Date;
    public string Deadline => DaysUntilDue > 0 ? $"Эцсийн хугацаа {DaysUntilDue} хоногийн дараа" : "";
    public string ExpiredDiscount => ParseDueDate(Discount?.EndsOn) is { } end && DueDate >= end
        ? $"Хямдрал {end.Month} сарын {end.Day} нд дууссан · үндсэн үнийг сэргээгдсэн" : "";

    private DateOnly? DueDate { get; } = ParseDueDate(Date);
    private int DaysUntilDue => !IsPaused && Today is { } today && DueDate is { } date ? date.DayNumber - today.DayNumber : 0;

    internal static DateOnly? ParseDueDate(string? date) => DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture,
        DateTimeStyles.None, out var due) ? due : null;
}
