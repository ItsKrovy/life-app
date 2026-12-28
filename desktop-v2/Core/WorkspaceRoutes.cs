namespace Life.Core;

public enum WorkspacePage { Today, Spend, Transactions, Savings, Bills, Activity, Salary, Steam, Heater, Settings, Loans, GoldHeads }

public sealed record WorkspaceRoute(WorkspacePage Page, string Title, string Group, string Icon, params string[] Aliases)
{
    public static IReadOnlyList<WorkspaceRoute> All { get; } =
    [
        new(WorkspacePage.Today, "Өнөөдөр", "", "\uE80F", "/", "Today", "Home", "Тойм"),
        new(WorkspacePage.Spend, "Зарлага", "Санхүү", "\uE8C7", "/spend", "/finance", "Spend", "Finance", "Overview"),
        new(WorkspacePage.Transactions, "Гүйлгээ", "Санхүү", "\uE8A5", "/spend/transactions", "/spend/expenses", "Transactions", "Ledger"),
        new(WorkspacePage.Savings, "Хадгаламж", "Санхүү", "\uE8D0", "/savings", "/savings/plan", "/ai/savings", "Savings", "Accounts", "Savings Plan"),
        new(WorkspacePage.Loans, "Зээл", "Санхүү", "\uE8C7", "/loans", "Loans", "Debt"),
        new(WorkspacePage.Bills, "Төлбөр", "Санхүү", "\uE8C4", "/subscriptions", "Bills", "Subscriptions"),
        new(WorkspacePage.Activity, "Үйл ажиллагаа", "Санхүү", "\uE945", "/spend/logs", "Activity", "Logs"),
        new(WorkspacePage.Salary, "Цалин", "Санхүү", "\uE8D4", "/spend/salary-logs", "Salary"),
        new(WorkspacePage.Steam, "Steam жагсаалт", "Хэрэгслүүд", "\uE734", "Steam", "Wishlist"),
        new(WorkspacePage.GoldHeads, "Rise of Kingdoms", "Хэрэгслүүд", "\uE7C1", "/gaming", "RoK", "Gold Heads", "Алтан баримал"),
        new(WorkspacePage.Heater, "Халаагуур", "Хэрэгслүүд", "\uE9CA", "/status", "/status/electric-heater-schedule", "Heater", "Schedule"),
        new(WorkspacePage.Settings, "Тохиргоо", "Тохиргоо", "\uE713", "Settings", "Connection", "Sync", "Updates", "Синк", "Холболт"),
    ];

    public static WorkspacePage? Resolve(string route)
    {
        var path = route.Length > 1 ? route.TrimEnd('/') : route;
        return All.FirstOrDefault(item => item.Aliases.Any(alias => alias.StartsWith('/')
            && string.Equals(alias, path, StringComparison.OrdinalIgnoreCase)))?.Page;
    }
}
