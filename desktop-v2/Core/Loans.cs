namespace Life.Core;

public sealed record LoanPayment(string Id, decimal Amount, DateOnly Date, string? ExpenseId = null);
public sealed record LoanFields(string Note, decimal Amount, DateOnly DueDate, int? ReminderDays);
public sealed record Loan(string Id, string Note, decimal Amount, DateOnly DueDate, string CreatedAt,
    string? UpdatedAt = null, string? PaidAt = null, int? ReminderDays = 7, LoanPayment[]? Payments = null)
{
    public string Revision => UpdatedAt ?? CreatedAt;
    public decimal Remaining => PaidAt is not null ? 0 : Math.Max(0, Amount - (Payments ?? []).Sum(payment => payment.Amount));
    public bool CanDelete => PaidAt is null && (Payments?.Length ?? 0) == 0;
    public int DaysUntil(DateOnly today) => DueDate.DayNumber - today.DayNumber;
    public bool ReminderDue(DateOnly today) => Remaining > 0
        && (DaysUntil(today) <= 0 || ReminderDays is { } days && DaysUntil(today) <= days);
}

public sealed record LoanOverview(decimal Outstanding, decimal Paid, decimal DueSoonAmount,
    int DueSoonCount, int OverdueCount, decimal? RemainingAfterLoans);
public sealed record LoansSnapshot(Loan[]? All, LoanOverview? Overview = null);
public sealed record ExpenseReference(string Id, decimal Amount, string Date);
public sealed record PaymentAmount(decimal Amount, DateOnly Date);
public sealed record FinanceChange(string Action, string OperationId, string? TargetId = null,
    string? Expected = null, LoanFields? Loan = null, PaymentAmount? Payment = null, ExpenseReference? Expense = null,
    decimal? ExpectedRemaining = null);
