using System.ComponentModel;
using System.IO;
using System.Net.Http;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record ReceiptDetail(string Amount, string Balance, string Date, string Note, string? MissingAmount = null);

internal sealed class TransactionRow
    (Expense expense, SyncSession session, Func<ExpenseCategoryChange, CancellationToken, Task> save, bool bankOnly = false,
        Func<ExpenseSourceChange, CancellationToken, Task>? saveSource = null,
        Func<BankRefundChange, CancellationToken, Task>? saveRefund = null)
    : INotifyPropertyChanged
{
    private readonly CancellationToken cancellation = session.Cancellation;
    private Expense current = expense;
    private string? confirmedCategory = expense.Category;
    private Category[] options = [];
    private Category[] categories = [];
    private ExpenseCategoryChange? pending;
    private long refreshAfter;
    private bool saving;
    private string status = "";
    private string bankDetail = "";

    public event PropertyChangedEventHandler? PropertyChanged;
    public string Id => current.Id;
    public bool BankOnly { get; } = bankOnly;
    public string Date { get; private set; } = "";
    public string Amount { get; private set; } = "";
    public ReceiptDetail? Receipt { get; private set; }
    public bool HasMissing => Receipt?.MissingAmount is not null;
    public string MissingLabel => HasMissing ? $"Бүртгэлгүй дүн · {Receipt!.MissingAmount}" : "";
    public Transaction? LinkableExpense { get; private set; }
    public Transaction? AllocatableExpense { get; private set; }
    public Transaction? SourceExpense { get; private set; }
    public Transaction? BankTransaction { get; private set; }
    public bool CanManageRefund => !HasPending && saveRefund is not null &&
        BankTransaction is { RefundLinkable: true } or { RefundUnlinkable: true };
    public string RefundDetail { get; private set; } = "";
    public bool HasRefund => RefundDetail.Length != 0;
    public bool ShowAllocation => !HasPending && AllocatableExpense is not null;
    public string LinkedBill { get; private set; } = "";
    public bool IsCredit => bankDetail == "Банкны орлого";
    public bool IsBank => bankDetail is "Банкны орлого" or "Банкны зарлага";
    public string DirectionIcon => IsCredit ? "↙" : "↗";
    public string Description
    {
        get
        {
            var note = current.Note?.Trim() ?? "";
            return string.Equals(note, CategoryLabel, StringComparison.OrdinalIgnoreCase) ||
                string.Equals(note, Label(current.Category), StringComparison.OrdinalIgnoreCase) ? "" : note;
        }
    }
    public bool MatchesSearch(string text) =>
        Title.Contains(text, StringComparison.CurrentCultureIgnoreCase)
        || CategoryLabel.Contains(text, StringComparison.CurrentCultureIgnoreCase)
        || Context.Contains(text, StringComparison.CurrentCultureIgnoreCase)
        || RefundDetail.Contains(text, StringComparison.CurrentCultureIgnoreCase)
        || Amount.Contains(text, StringComparison.CurrentCultureIgnoreCase);

    public string Title => Description.Length > 0 ? Description : IsCredit && !HasRefund ? "Банкны орлого" : CategoryLabel;
    public string Context => bankDetail.Length == 0 ? Date : $"{Date}  ·  {SourceLabel}";
    private string SourceLabel => IsCredit && HasRefund ? "Банкны буцаалт"
        : BankOnly && IsBank && !IsCredit ? "Банкны зарлага · Нийт зарлагад ороогүй" : bankDetail;
    public string CategoryLabel => IsCredit ? HasRefund ? "Буцаалт" : "Орлого"
        : BankOnly && BankTransaction is { BankCategorized: false } && SelectedCategory == "other"
            ? "Банкны төлбөр" : Label(SelectedCategory);
    public Category[] Options => options;
    public bool HasPicker => current.CategoryEditable && confirmedCategory is not null && options.Length > 0;
    public bool CanPick => HasPicker && pending is null && (status.Length == 0 || session.ReadsApplied >= refreshAfter);
    public bool HasPending => pending is not null;
    public bool CanLinkBill => LinkableExpense is not null && !HasPending;
    public bool HasLinkedBill => LinkedBill.Length > 0;
    public bool CanRetry => pending is not null && !saving;
    public string Status => status;

    public string? SelectedCategory => pending?.Category ?? confirmedCategory;

    public void ChooseCategory(string category)
    {
        if (!CanPick || category == confirmedCategory || !options.Any(option => option.Id == category))
            return;
        pending = new(Guid.NewGuid().ToString("N"), Id, confirmedCategory!, category, BankOnly);
        _ = SaveAsync();
    }

    public void Apply(Expense data, Category[] currentCategories, string date, string amount, string bankDetail = "",
        Transaction? linkableExpense = null, string linkedBill = "", ReceiptDetail? receipt = null,
        Transaction? allocatableExpense = null, Transaction? sourceExpense = null, string refundDetail = "")
    {
        current = data;
        categories = currentCategories;
        LinkableExpense = linkableExpense;
        AllocatableExpense = allocatableExpense;
        BankTransaction = sourceExpense?.Bank is null ? null : sourceExpense;
        if (RefundDetail != refundDetail)
        {
            RefundDetail = refundDetail;
            Changed(nameof(RefundDetail));
            Changed(nameof(HasRefund));
        }
        SourceExpense = sourceExpense is { SourceEditable: true, Bank: null, BankOnly: false, Date: not null }
            && !BankOnly && saveSource is not null ? sourceExpense : null;
        if (Receipt != receipt)
        {
            Receipt = receipt;
            Changed(nameof(Receipt));
            Changed(nameof(HasMissing));
            Changed(nameof(MissingLabel));
        }
        if (LinkedBill != linkedBill)
        {
            LinkedBill = linkedBill;
            Changed(nameof(LinkedBill));
            Changed(nameof(HasLinkedBill));
        }
        if (this.bankDetail != bankDetail)
        {
            this.bankDetail = bankDetail;
            Changed(nameof(IsCredit));
            Changed(nameof(IsBank));
            Changed(nameof(DirectionIcon));
        }
        if (pending is null && session.ReadsApplied >= refreshAfter)
            confirmedCategory = data.Category;
        if (Date != date)
        {
            Date = date;
            Changed(nameof(Date));
        }
        if (Amount != amount)
        {
            Amount = amount;
            Changed(nameof(Amount));
        }
        options = current.CategoryEditable
            ? categories.Where(option => option.Id is not ("savings" or "self_tax")).ToArray()
            : [];
        if (current.CategoryEditable && SelectedCategory is { } selected && !options.Any(option => option.Id == selected))
            options = [new(selected, Label(selected)), ..options];
        UpdateCategoryDisplay();
    }

    public async Task SaveRefundAsync(BankRefundChange change)
    {
        cancellation.ThrowIfCancellationRequested();
        if (saveRefund is null || BankTransaction?.Bank?.Id is not { } id || (id != change.DebitId && id != change.CreditId))
            throw new LifeApiException("Гүйлгээний мэдээллээ шинэчилнэ үү.", rejected: true);
        try { await saveRefund(change, cancellation); }
        finally { if (!cancellation.IsCancellationRequested) session.Refresh(); }
    }

    public async Task SaveSourceAsync(ExpenseSourceChange change)
    {
        cancellation.ThrowIfCancellationRequested();
        if (saveSource is null || change.ExpenseId != Id)
            throw new LifeApiException("Гүйлгээний мэдээллээ шинэчилнэ үү.", rejected: true);
        try { await saveSource(change, cancellation); }
        finally { if (!cancellation.IsCancellationRequested) session.Refresh(); }
    }

    public async Task SaveAsync()
    {
        if (pending is not { } change || saving || cancellation.IsCancellationRequested)
            return;

        saving = true;
        status = "Хадгалж байна…";
        UpdateCategoryDisplay();
        var refresh = false;
        try
        {
            await save(change, cancellation);
            if (cancellation.IsCancellationRequested)
                return;
            confirmedCategory = change.Category;
            pending = null;
            status = "";
            refresh = true;
        }
        catch (OperationCanceledException) when (cancellation.IsCancellationRequested) { return; }
        catch (LifeApiException error) when (error.Conflict || error.Rejected)
        {
            if (cancellation.IsCancellationRequested)
                return;
            pending = null;
            status = error.Message;
            refresh = true;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            if (!cancellation.IsCancellationRequested)
                status = error is LifeApiException { Unauthorized: true }
                    ? "Холбох эрхгүй байна." : "Ангилал хадгалагдсан эсэхийг баталгаажуулж чадсангүй.";
        }
        finally
        {
            saving = false;
            if (!cancellation.IsCancellationRequested)
            {
                if (refresh)
                    refreshAfter = session.ReadsStarted + 1;
                UpdateCategoryDisplay();
                if (refresh)
                    session.Refresh();
            }
        }
    }

    private string Label(string? id) => categories.FirstOrDefault(option => option.Id == id)?.Label ?? id ?? "Ангилалгүй";

    private void UpdateCategoryDisplay()
    {
        Changed(nameof(CategoryLabel));
        Changed(nameof(Title));
        Changed(nameof(Context));
        Changed(nameof(Status));
        Changed(nameof(HasPicker));
        Changed(nameof(CanPick));
        Changed(nameof(CanLinkBill));
        Changed(nameof(ShowAllocation));
        Changed(nameof(CanRetry));
    }

    private void Changed(string name) => PropertyChanged?.Invoke(this, new(name));
}
