using System.Globalization;

namespace Life.Core;

public sealed record SalaryLog(SalaryEntry[]? Entries, SalaryTotals? Totals = null, SalaryRate? IncomeRate = null,
    DocumentVersion? Version = null, bool CanEdit = false);
public sealed record SalaryTotals(decimal ReceivedMnt, decimal? AverageMnt, int Months, int Pending,
    decimal EstimatedUsd, decimal? EstimatedMnt);
public sealed record SalaryEntry(string Id, string Month, decimal GrossUsd, decimal? EstimatedMnt, decimal? ReceivedMnt,
    decimal EstimatedUsd, SalaryRate? IncomeRate);
public sealed record SalaryRate(decimal Rate, string Date);
public sealed record SalaryEstimate(decimal NetUsd, decimal? NetMnt);
public sealed record SalaryReceipt(decimal AmountMnt, string LockedAt);
public sealed record SalaryDraft(string Id, string Month, decimal GrossUsd, SalaryRate? IncomeRate, SalaryReceipt? Receipt)
{
    public static bool ValidMonth(string month) =>
        DateOnly.TryParseExact(month + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date)
        && date.Year >= 1000;

    public static bool TryAmount(string text, out decimal amount) =>
        decimal.TryParse(text.Trim(), NumberStyles.AllowDecimalPoint, CultureInfo.CurrentCulture, out amount)
        && amount is >= 0 and <= 90071992547409.91m && amount == Math.Round(amount, 2);
}
public sealed record SalaryChange(string Action, string OperationId, DocumentVersion? Expected, SalaryDraft Entry);
