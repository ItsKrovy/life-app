using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record LoanRow(Loan Loan, DateOnly Today, string Currency)
{
    public string Title => string.IsNullOrWhiteSpace(Loan.Note) ? "Зээл" : Loan.Note;
    public string Balance => LifeViewModel.FormatMoney(Loan.Remaining, Currency);
    public string LinkLabel
    {
        get
        {
            var created = DateTimeOffset.TryParse(Loan.CreatedAt, out var at)
                ? $" · Бүртгэсэн {TimeZoneInfo.ConvertTimeBySystemTimeZoneId(at, LifeConnection.TimeZone):yyyy.MM.dd}" : "";
            return $"Зээл · {Title} · {Balance}\nТөлөх хугацаа {Loan.DueDate:yyyy.MM.dd}{created}";
        }
    }
    public string Detail => $"Нийт {LifeViewModel.FormatMoney(Loan.Amount, Currency)} · Хугацаа {Loan.DueDate:yyyy.MM.dd}";
    public string Status => Loan.Remaining == 0 ? "Төлж дууссан" : Loan.DaysUntil(Today) switch
    {
        < 0 and var days => $"Хугацаа {Math.Abs(days)} хоног хэтэрсэн",
        0 => "Өнөөдөр төлөх",
        var days when Loan.ReminderDue(Today) => $"Сануулах · {days} хоног үлдсэн",
        var days => $"{days} хоног үлдсэн",
    };
    public bool IsOpen => Loan.Remaining > 0;
    public bool CanDelete => Loan.CanDelete;
    public string PaymentHistory => string.Join("\n", (Loan.Payments ?? []).OrderByDescending(payment => payment.Date)
        .Select(payment => $"{payment.Date:yyyy.MM.dd} · {LifeViewModel.FormatMoney(payment.Amount, Currency)}"
            + (payment.ExpenseId is null ? " · Гараар бүртгэсэн" : " · Гүйлгээтэй холбосон")));
    public bool HasPayments => Loan.Payments is { Length: > 0 };
}

internal sealed partial class LifeViewModel
{
    public bool CanSettleLoan => session?.Current?.Capabilities?.LoanSettlement == 1;
    public bool CanManageLoans => connection is not null && session?.Current?.Capabilities?.FinanceAllocation == 1;
    internal static DateOnly FinanceToday => DateOnly.FromDateTime(
        TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, LifeConnection.TimeZone).Date);
    public LoanRow[] Loans => (session?.Current?.Spend?.Loans?.All ?? [])
        .Where(loan => loan is not null)
        .Select(loan => new LoanRow(loan, FinanceToday, session?.Current?.Currency ?? "MNT"))
        .OrderByDescending(row => row.IsOpen).ThenBy(row => row.Loan.DueDate).ToArray();
    public bool HasOpenLoans => Loans.Any(row => row.IsOpen);
    public string LoanHeadline => (Loans.FirstOrDefault(row => row.Loan.ReminderDue(row.Today))
        ?? Loans.FirstOrDefault(row => row.IsOpen)) is { } next
        ? $"{next.Title} · {next.Balance} · {next.Status}" : "Төлөх үлдэгдэлтэй зээл алга.";
    public string TotalLoanBalance => session?.Current?.Spend?.Loans?.Overview is { } overview
        ? $"Зээлийн нийт үлдэгдэл {Money(overview.Outstanding)}" : "";
    public string LoanBudget => session?.Current?.Spend?.Loans?.Overview?.RemainingAfterLoans is { } remaining
        ? $"Энэ мөчлөгийн зээлд нөөцөлсний дараа: {Money(remaining)}" : "";
    public SpendingCard[] LoanMetrics => session?.Current?.Spend?.Loans?.Overview is { } overview
        ? [new("Зээлийн үлдэгдэл", Money(overview.Outstanding)), new("Ойрын төлөлт", Money(overview.DueSoonAmount)),
           new("Нийт төлсөн", Money(overview.Paid))]
        : [];

    private DateOnly lastLoanCalendarDate;
    private void RefreshLoanCalendar(DateTimeOffset now)
    {
        var day = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(now, LifeConnection.TimeZone).Date);
        if (day == lastLoanCalendarDate) return;
        lastLoanCalendarDate = day;
        OnChanged(nameof(Loans));
        OnChanged(nameof(LoanHeadline));
    }

    public async Task<string?> SaveFinanceAsync(FinanceChange change)
    {
        if (connection is not { } saved || session is not { } active || !CanManageLoans)
            throw new LifeApiException("Холболтоо шинэчлээд дахин оролдоно уу.", rejected: true);
        try { return await api.FinanceAsync(saved, change, active.Cancellation); }
        finally { if (change.Action != "suggest-loans") active.Refresh(); }
    }
}
