using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record CycleProgressRow(string Summary, string Detail, int Percent)
{
    public static CycleProgressRow? Create(Survival? cycle, Func<decimal?, string> money)
    {
        if (cycle is not { Status: "active", Remaining: { } remaining, Usage: { Percent: { } percent } usage })
            return null;

        var items = new List<string> { $"Зарцуулсан {money(usage.Spent)}" };
        if (usage.LoanPayments > 0) items.Add($"Зээлийн төлөлт {money(usage.LoanPayments)}");
        if (usage.Savings > 0) items.Add($"Хуримтлал {money(usage.Savings)}");
        if (usage.Bills > 0) items.Add($"Төлбөр {money(usage.Bills)}");
        return new($"Ашигласан {money(usage.Used)} / {money(usage.Total)} ({percent}%) · Төсвийн үлдэгдэл {money(remaining)}",
            string.Join(" · ", items), percent);
    }
}
