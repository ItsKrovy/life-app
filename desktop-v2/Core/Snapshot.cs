using System.Text.Json;

namespace Life.Core;

public sealed record LifeConnection(Uri Server, string Secret, Guid Scope)
{
    public const string DefaultServer = "https://glpzghoo.vercel.app";
    public const string TimeZone = "Asia/Ulaanbaatar";

    public static LifeConnection Create(string server, string secret)
    {
        if (!Uri.TryCreate(server.Trim(), UriKind.Absolute, out var uri)
            || !(uri.Scheme == "https" || (uri.Scheme == "http" && uri.IsLoopback))
            || uri.UserInfo.Length != 0 || uri.AbsolutePath != "/"
            || uri.Query.Length != 0 || uri.Fragment.Length != 0)
            throw new ArgumentException("Enter an HTTPS server origin. HTTP is available for localhost.");
        secret = secret.Trim();
        if (secret.Length == 0 || secret.Any(c => c < '!' || c > '~'))
            throw new ArgumentException("Enter the mobile secret used by your Life server.");
        return new LifeConnection(uri, secret, Guid.NewGuid());
    }

    public override string ToString() => Server.GetLeftPart(UriPartial.Authority);
}

public sealed record Expense(string Id, decimal Amount, string? Note, string? Category, DateTimeOffset? CreatedAt,
    bool CategoryEditable = false);
public sealed record ExpenseCategoryChange(string OperationId, string ExpenseId, string ExpectedCategory, string Category);
public sealed record Category(string Id, string Label);
public sealed record Spend(
    decimal? TodayTotal, decimal? WeekTotal, decimal? MonthTotal,
    Expense[]? Expenses, Category[]? Categories, Transaction[]? Transactions,
    BalanceComparison? BalanceComparison);
public sealed record Transaction(string Id, string? Note, string? Category, string? Date,
    decimal Amount, BankReceipt? Bank);
public sealed record BankReceipt(string? Direction);
public sealed record BalanceComparison(decimal? CurrentBalance, string? Basis, string? CurrentObservedOn);
public sealed record Savings(decimal? Balance, decimal? DailyInterest, decimal? MonthlyNetInterest, Deposit[]? DepositHistory);
public sealed record Deposit(string Id, string? Date, decimal Amount, string? Note);
public sealed record Bill(string Id, string Name, decimal Amount, string NextDue, string? Frequency);
public sealed record Bills(Bill[]? Items, string[]? UnavailableBillIds);

public sealed record Snapshot(
    bool Ok, int Version, DateTimeOffset GeneratedAt, DateOnly? CalendarDate, string? Currency,
    Spend? Spend, HeaterSchedule? Heater, RealtimeConfig? Realtime, FastingSnapshot? Fasting,
    Savings? Savings, Bills? Bills,
    ActionLog? ActionLog = null, SalaryLog? SalaryLogs = null, SteamWishlist? SteamWishlist = null);

public sealed record ActionLog(ActionLogEntry[]? Entries);
public sealed record ActionLogEntry(string Id, DateTimeOffset? At, string Title, string? Detail, string? Source);
public sealed record SalaryLog(SalaryEntry[]? Entries);
public sealed record SalaryEntry(string Id, string Month, decimal GrossUsd, decimal EstimatedMnt, decimal? ReceivedMnt);
public sealed record SteamWishlist(SteamWish[]? Items, decimal? UsdToMntRate);
public sealed record SteamWish(string Id, string Name, uint? AppId, decimal? RegularPriceUsdCents,
    SteamSale? ManualSale, SteamSale? SteamSale);
public sealed record SteamSale(int Percent, decimal PriceUsdCents, DateTimeOffset? EndsAt);

public sealed record ExpenseEvent(string? Currency, Expense[]? AddedExpenses, Spend? Spend);
public sealed record DocumentChange(string Pathname, string OperationId);

public sealed record RealtimeConfig(bool Enabled, string? Key, string? Cluster, string? Channel, string? Event)
{
    public Uri? SocketUri()
    {
        static bool Safe(string? value) => value is { Length: > 0 and < 128 }
            && value.All(c => char.IsAsciiLetterOrDigit(c) || c == '-');
        return Enabled && Safe(Key) && Safe(Cluster) && Channel == "spend" && Event == "expense-added"
            ? new Uri($"wss://ws-{Cluster}.pusher.com/app/{Key}?protocol=7&client=life-wpf&version=1.0&flash=false")
            : null;
    }
}

public static class LifeJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
}
