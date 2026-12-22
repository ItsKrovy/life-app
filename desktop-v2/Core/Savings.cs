using System.Text.Json;

namespace Life.Core;

public sealed record Savings(decimal? Balance, decimal? DailyInterest, decimal? MonthlyNetInterest, SavingsGoals? Goals,
    string? AccountNumber = null)
{
    public string? NumberFor(string accountId)
    {
        var raw = accountId == SavingsAccount.RetirementId ? AccountNumber
            : Goals?.Accounts?.FirstOrDefault(account => account?.Id == accountId)?.AccountNumber
              ?? Goals?.ArchivedAccounts?.FirstOrDefault(account => account?.Id == accountId)?.AccountNumber;
        return string.IsNullOrWhiteSpace(raw) ? null
            : string.Join(" ", raw.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
    }
}
public sealed record SavingsGoals(string? RetirementName, SavingsAccount[]? Accounts, SavingsAccount[]? ArchivedAccounts,
    SavingsPlan? CurrentPlan);
public sealed record SavingsAccount(string Id, string Name, decimal Balance, decimal? TargetAmount, string? TargetDate,
    bool Archived = false, string? AccountNumber = null)
{
    public const string RetirementId = "retirement";
    public const string EmergencyFundId = "emergency-fund";
}

public sealed record SavingsTransfer(string OperationId, string AccountId, decimal Amount, DateOnly Date, string Note)
{
    public string Action => "transfer";
}

public sealed record SavingsPlan(string StartDate, string EndDate, string Summary, SavingsAllocation[] Allocations,
    decimal? AvailableCash, decimal? Commitments, decimal? LivingCosts, decimal? Buffer,
    SavingsPlanAccount[]? Accounts, RetirementImpact? RetirementImpact);
public sealed record SavingsPlanAccount(string Id, string Name);
public sealed record SavingsAllocation(string AccountId, decimal Amount, string Reason, string? Name = null);
public sealed record RetirementImpact(decimal BalanceWithoutTransfer, decimal BalanceWithTransfer);
public sealed record SavingsDraft(JsonElement Recommendation, string Proof, decimal? FutureSalary = null);
public sealed record FutureSalaryPlan(decimal Salary, SavingsPlan Plan);
