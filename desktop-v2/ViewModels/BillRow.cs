using System.Globalization;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record BillRow(string Description, string Detail, string Amount, string Date,
    DateOnly? CycleEnd, EditableBill? Editable = null)
{
    public bool IsPaused => Editable?.Paused == true;
    public bool IsNextCycle => !IsPaused && DueDate > CycleEnd;
    public bool CanEdit => Editable is not null;
    public bool CanRecordPayment => !IsNextCycle && DueDate is not null && Editable is { Paused: false, PaymentDue: not null };

    private DateOnly? DueDate { get; } = ParseDueDate(Date);

    internal static DateOnly? ParseDueDate(string date) => DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture,
        DateTimeStyles.None, out var due) ? due : null;
}
