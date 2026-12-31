using System.Text.Json;
using System.Text.Json.Serialization;

namespace Life.Core;

public sealed record LifeConnection(Uri Server, string Secret, Guid Scope)
{
    [JsonIgnore]
    public Func<CancellationToken, Task<string>>? SessionAccess { get; init; }
    public const string DefaultServer = "https://glpzghoo.vercel.app";
    public const string TimeZone = "Asia/Ulaanbaatar";

    public static LifeConnection Create(string server, string secret)
    {
        if (!Uri.TryCreate(server.Trim(), UriKind.Absolute, out var uri)
            || !(uri.Scheme == "https" || (uri.Scheme == "http" && uri.IsLoopback))
            || uri.UserInfo.Length != 0 || uri.AbsolutePath != "/"
            || uri.Query.Length != 0 || uri.Fragment.Length != 0)
            throw new ArgumentException("Серверийн үндсэн HTTPS хаягийг оруулна уу. HTTP нь зөвхөн localhost-д боломжтой.");
        secret = secret.Trim();
        if (secret.Length == 0 || secret.Any(c => c < '!' || c > '~'))
            throw new ArgumentException("Life серверийн гар утасны нууц түлхүүрийг оруулна уу.");
        return new LifeConnection(uri, secret, Guid.NewGuid());
    }

    public override string ToString() => Server.GetLeftPart(UriPartial.Authority);
}

public sealed record Expense(string Id, decimal Amount, string? Note, string? Category, DateTimeOffset? CreatedAt,
    bool CategoryEditable = false);
public sealed record ExpenseCategoryChange(string OperationId, string ExpenseId, string ExpectedCategory, string Category, bool BankOnly = false);
public sealed record ExpenseCreate(string OperationId, decimal Amount, string Note, string Category, DateOnly Date, string Currency,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool DifferentSource = false);
public sealed record ExpenseSourceChange(string OperationId, string ExpenseId, decimal Amount, string Date, bool DifferentSource);
public sealed record Capabilities(int ExpenseCreate = 0, int FinanceAllocation = 0, int LoanSettlement = 0, int ExpenseSource = 0);
public sealed record Category(string Id, string Label);
public sealed record Spend(
    decimal? TodayTotal, decimal? WeekTotal, decimal? MonthTotal,
    Expense[]? Expenses, Category[]? Categories, Transaction[]? Transactions,
    BalanceComparison? BalanceComparison, Survival? Survival = null, bool? TrackingEnabled = null,
    LoansSnapshot? Loans = null, decimal? DailyLimit = null, int? RecoveryDays = null, BankSwitch? BankSwitch = null, string? BankSwitchCycleId = null)
{
    [JsonIgnore]
    public bool HasBankBalance => BalanceComparison is { Basis: "bank", CurrentBalance: not null };

    [JsonIgnore]
    public decimal? DisplayBalance => HasBankBalance ? BalanceComparison!.CurrentBalance
        : Survival is { Status: "active", Remaining: { } available } ? available : BalanceComparison?.CurrentBalance;

    // Older cached snapshots only have the remaining-cash projection.
    [JsonIgnore]
    public decimal? DailyAllowance => Survival is { Status: "active" } && (DailyLimit ?? Survival.DailySurvival) is { } daily
        ? Math.Max(0, daily) : null;
}
public sealed record CycleUsage(decimal Spent, decimal Savings, decimal LoanPayments, decimal Bills,
    decimal Used, decimal Total, int? Percent);
public sealed record Survival(string? Status, decimal? Remaining, DateOnly? EndDate = null, decimal? DailySurvival = null,
    int? DaysLeft = null, CycleUsage? Usage = null)
{
    public DateOnly? BillCycleEnd => Status is "active" or "awaiting_balance" ? EndDate : null;
}
public sealed record Transaction(string Id, string? Note, string? Category, string? Date,
    decimal Amount, BankReceipt? Bank, bool BankOnly = false, bool? CategoryEditable = null, DateTimeOffset? CreatedAt = null,
    string? BillId = null, bool BillLinkable = false, bool SavingsLinkable = false, bool LoanLinkable = false,
    string? SavingsAccountId = null, string? LoanId = null, bool DifferentSource = false, bool SourceEditable = false,
    bool RefundLinkable = false, string? RefundPartnerId = null, string? RefundLinkedAt = null, bool RefundUnlinkable = false,
    DateTimeOffset? RefundedAt = null, bool BankCategorized = false);
public sealed record BankReceipt(string? Direction, decimal? Amount = null, decimal? Balance = null,
    string? Note = null, DateTimeOffset? OccurredAt = null, decimal? MissingAmount = null, string? Id = null, string? Date = null);
public sealed record BalanceComparison(decimal? CurrentBalance, string? Basis, string? CurrentObservedOn);
public sealed record Bill(string Id, string Name, decimal Amount, string NextDue, string? Frequency,
    DateOnly? PeriodStart = null, DateOnly? PeriodEnd = null, decimal? OriginalAmount = null,
    string? OriginalCurrency = null, BillDiscount? Discount = null);
public sealed record BillDiscount(decimal? Percent = null, DateOnly? StartsOn = null, DateOnly? EndsOn = null);
public sealed record HourlyBillForecast(string Id, string Name, decimal Amount, string Currency, string NextDue, DateTimeOffset EstimatedAt);
public sealed record Bills(Bill[]? Items, string[]? UnavailableBillIds, BillEditing? Editing = null,
    HourlyBillForecast[]? HourlyForecasts = null);
public sealed record BillEditing(string[] Categories, string[] Currencies, EditableBill[] Items, EditableBill[]? HourlyItems = null);
public sealed record EditableBill(string Id, bool Paused, BillFields Fields, string? PaymentDue = null,
    ProjectedCredit? ProjectedCredit = null);
public sealed record ProjectedCredit(string Balance, DateTimeOffset ObservedAt);
public sealed record HourlyCredit(string Balance, string Threshold, string Rate, string ObservedAt);
public sealed record BillFields(string Name, decimal Amount, string Currency, string Category, string Frequency,
    DateOnly NextDue, bool Autopay, bool Essential, string Remarks, string Notes,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] HourlyCredit? HourlyCredit = null);
public sealed record BillChange(string OperationId, string? Id, BillFields? Expected, BillFields Bill);
public sealed record ExpenseBillPayment(string OperationId, string BillId, string DueDate, string ExpenseId, decimal Amount, string Date);

public sealed record Snapshot(
    bool Ok, int Version, DateTimeOffset GeneratedAt, DateOnly? CalendarDate, string? Currency,
    Spend? Spend, HeaterSchedule? Heater, RealtimeConfig? Realtime,
    Savings? Savings, Bills? Bills,
    ActionLog? ActionLog = null, SalaryLog? SalaryLogs = null, SteamWishlist? SteamWishlist = null,
    Capabilities? Capabilities = null, ElectricityMeter? Electricity = null, GoldHeadReport? GoldHeads = null);

public sealed record ElectricityMeter(DateOnly? StartedOn, DateOnly? LatestReading);

public sealed record ActionLog(ActionLogEntry[]? Entries);
public sealed record ActionLogEntry(string Id, DateTimeOffset? At, string Title, string? Detail, string? Source);
public sealed record SteamWishlist(SteamWish[]? Items, decimal? UsdToMntRate, bool CanEdit = false);
public sealed record SteamWish(string Id, string Name, uint? AppId, decimal? RegularPriceUsdCents,
    SteamSale? ManualSale, SteamSale? SteamSale)
{
    public SteamSale? ActiveSale(DateTimeOffset now)
    {
        static bool IsActive(SteamSale? sale, DateTimeOffset at) => sale is not null && (sale.EndsAt is null || sale.EndsAt > at);
        return IsActive(ManualSale, now) ? ManualSale : IsActive(SteamSale, now) ? SteamSale : null;
    }
}
public sealed record SteamSale(int Percent, decimal PriceUsdCents, DateTimeOffset? EndsAt);
public sealed record SteamWishFields(string Name, SteamSale? ManualSale);
public sealed record SteamWishChange(string OperationId, string Id, SteamWishFields Expected, SteamWishFields? Game);

public sealed record ExpenseEvent(string? Currency, Expense[]? AddedExpenses, Spend? Spend);
public sealed record DocumentChange(string Pathname, string OperationId);

public sealed record RealtimeConfig(bool Enabled, string? Key, string? Cluster, string? Channel, string? Event)
{
    public Uri? SocketUri()
    {
        static bool Safe(string? value) => value is { Length: > 0 and < 128 }
            && value.All(c => char.IsAsciiLetterOrDigit(c) || c == '-');
        return Enabled && Safe(Key) && Safe(Cluster) && Channel is ("spend" or "presence-life-documents") && Event == "expense-added"
            ? new Uri($"wss://ws-{Cluster}.pusher.com/app/{Key}?protocol=7&client=life-wpf&version=1.0&flash=false")
            : null;
    }
}

public static class LifeJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);
}
