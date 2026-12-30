using System.Globalization;
using System.Security.Cryptography;
using Life.Core;
using desktop_v2.Windows;

namespace desktop_v2.ViewModels;

internal sealed record ExpenseCapture(Guid Scope, string Currency, DateOnly Date, Category[] Categories, ExpenseCreate? Pending, bool SupportsSource);

internal sealed partial class LifeViewModel
{
    private static readonly CultureInfo Mongolian = CultureInfo.GetCultureInfo("mn-MN");
    private ExpenseCreate? pendingExpense;
    private string expenseJournalError = "";
    private string workspaceCacheError = "";

    public string TodayTotal => Money(session?.Current?.Spend?.TodayTotal);
    public string DailyLimit => Money(session?.Current?.Spend?.DailyAllowance);
    public CycleProgressRow? CycleProgress => session?.Current?.Spend is { } spend
        ? CycleProgressRow.Create(spend.Survival, Money, spend.RecoveryDays) : null;
    public string CycleDaysLeft => session?.Current?.Spend?.Survival is { Status: "active", DaysLeft: > 0 } plan
        ? plan.DailySurvival is >= 0 ? $"Үлдсэн {plan.DaysLeft} хоногт өдөрт дунджаар {Money(plan.DailySurvival)} ногдоно" : $"{plan.DaysLeft} хоног үлдсэн"
        : "";
    public BillRow[] NextBills => Bills.Where(bill => !bill.IsPaused).Take(3).ToArray();
    public TableRow[] RecentActivity => Activity.Take(4).ToArray();
    public TransactionRow[] RecentTransactions => Transactions.Take(4).ToArray();
    public bool HasLedgerRows => Transactions.Length != 0;
    internal DateOnly? LedgerCalendarDate => session?.Current?.CalendarDate;
    public string LedgerCacheNotice => session?.IsFromDisk == true ? "Түр хадгалсан сүүлийн 100 хүртэлх гүйлгээ." : "";

    public string Appearance
    {
        get => preferences.Appearance is "System" or "Light" ? preferences.Appearance : "Dark";
        set
        {
            if (value is not ("System" or "Light" or "Dark") || value == Appearance) return;
            try
            {
                var next = preferences with { Appearance = value };
                settings.SavePreferences(next);
                preferences = next;
            }
            catch (Exception error) when (IsStorageError(error))
            {
                PreferencesMessage = "Өнгөний горимыг хадгалж чадсангүй.";
            }
            OnChanged();
        }
    }

    internal WindowBounds? ReadWindowBounds()
    {
        try { return settings.ReadWindowBounds(); }
        catch (Exception error) when (IsStorageError(error)) { return null; }
    }

    internal void SaveWindowBounds(WindowBounds bounds)
    {
        try { settings.SaveWindowBounds(bounds); }
        catch (Exception error) when (IsStorageError(error)) { }
    }

    public string ExpenseCaptureLabel => pendingExpense is null ? "Зарлага нэмэх" : "Хүлээгдэж буй зарлагыг шалгах";
    public string ExpenseCaptureStatus => connection is null ? "Life серверт холбогдсоны дараа зарлага нэмнэ."
        : expenseJournalError.Length != 0 ? expenseJournalError
        : pendingExpense is not null ? "Хадгалалтын үр дүнг шалгах нэг зарлага байна."
        : session?.Current is null ? SyncStatus
        : session.IsFromDisk ? "Зарлага нэмэхийн өмнө мэдээллээ шинэчилнэ үү."
        : session.Current.Capabilities?.ExpenseCreate != 1 ? "Энэ сервер Windows-оос зарлага нэмэх боломжийг хараахан дэмжихгүй."
        : session.Current.Spend?.TrackingEnabled == false ? "Зарлагын бүртгэл унтраалттай байна." : "";

    public bool CanOpenExpenseCapture => connection is not null && expenseJournalError.Length == 0
        && (pendingExpense is not null || session?.Current is
            { Capabilities.ExpenseCreate: 1, CalendarDate: not null, Currency.Length: > 0, Spend.TrackingEnabled: true });

    public ExpenseCapture? GetExpenseCapture()
    {
        if (!CanOpenExpenseCapture || connection is not { } saved) return null;
        var snapshot = session?.Current;
        var categories = (snapshot?.Spend?.Categories ?? []).Where(category => category is not null
            && category.Id is not ("savings" or "self_tax")).ToArray();
        if (pendingExpense is { } pending)
        {
            if (!categories.Any(category => category.Id == pending.Category))
                categories = [..categories, new Category(pending.Category, pending.Category)];
            return new(saved.Scope, pending.Currency, pending.Date, categories, pending, pending.DifferentSource || snapshot?.Capabilities?.ExpenseSource == 1);
        }
        return new(saved.Scope, snapshot!.Currency!, snapshot.CalendarDate!.Value, categories, null, snapshot.Capabilities?.ExpenseSource == 1);
    }

    public async Task SaveQuickExpenseAsync(Guid scope, ExpenseCreate command)
    {
        if (connection is not { } saved || saved.Scope != scope || session is not { } active
            || expenseJournalError.Length != 0 || pendingExpense is { } previous && previous != command)
            throw new LifeApiException("Холболт эсвэл хадгалах хүсэлт өөрчлөгдсөн байна. Цонхыг дахин нээнэ үү.", rejected: true);

        if (command.DifferentSource && active.Current?.Capabilities?.ExpenseSource != 1)
            throw new LifeApiException("Зарлагын эх үүсвэрийг хадгалахын өмнө серверийн мэдээллийг шинэчилнэ үү.");

        if (pendingExpense is null)
        {
            settings.SavePendingExpense(scope, command);
            SetPendingExpense(command);
        }
        try
        {
            await api.CreateExpenseAsync(saved, command, active.Cancellation);
        }
        catch (LifeApiException error) when (error.Rejected)
        {
            ClearPendingExpense(scope);
            active.Refresh();
            throw;
        }
        ClearPendingExpense(scope);
        active.Refresh();
    }

    public bool IsPendingExpense(ExpenseCreate command) => pendingExpense == command;

    private CachedWorkspace? ReadWorkspaceCache(Guid scope)
    {
        workspaceCacheError = "";
        try { return settings.ReadWorkspaceCache(scope); }
        catch (Exception error) when (IsStorageError(error) || error is CryptographicException or FormatException)
        {
            workspaceCacheError = "Түр хадгалсан тоймыг уншиж чадсангүй.";
            return null;
        }
    }

    private void StoreWorkspaceCache(CachedWorkspace cache)
    {
        workspaceCacheError = "";
        try { settings.WriteWorkspaceCache(cache); }
        catch (Exception error) when (IsStorageError(error) || error is CryptographicException)
        {
            workspaceCacheError = "Тоймыг Windows-д түр хадгалж чадсангүй.";
        }
    }

    private void LoadPendingExpense(Guid scope)
    {
        pendingExpense = null;
        expenseJournalError = "";
        try { pendingExpense = settings.ReadPendingExpense(scope); }
        catch (Exception error) when (IsStorageError(error) || error is CryptographicException or FormatException)
        {
            expenseJournalError = "Хүлээгдэж буй зарлагын мэдээллийг Windows-оос уншиж чадсангүй.";
        }
    }

    private void ClearPendingExpense(Guid scope)
    {
        settings.ClearPendingExpense(scope);
        if (connection?.Scope == scope) SetPendingExpense(null);
    }

    private void SetPendingExpense(ExpenseCreate? command)
    {
        pendingExpense = command;
        OnChanged(nameof(ExpenseCaptureLabel));
        OnChanged(nameof(ExpenseCaptureStatus));
        OnChanged(nameof(CanOpenExpenseCapture));
    }
}
