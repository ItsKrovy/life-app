using System.ComponentModel;
using System.IO;
using System.Net.Http;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed class TransactionRow
    (Expense expense, SyncSession session, Func<ExpenseCategoryChange, CancellationToken, Task> save, bool bankOnly = false)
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
    private bool publishing;
    private string status = "";
    private string bankDetail = "";

    public event PropertyChangedEventHandler? PropertyChanged;
    public string Id => current.Id;
    public bool BankOnly { get; } = bankOnly;
    public string Date { get; private set; } = "";
    public string Amount { get; private set; } = "";
    public bool IsCredit => bankDetail == "Bank credit";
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
    public string Title => Description.Length > 0 ? Description : bankDetail.Length > 0 ? bankDetail : "Expense";
    public string Context => Description.Length > 0 && bankDetail.Length > 0 ? $"{Date}  ·  {bankDetail}" : Date;
    public string CategoryLabel => IsCredit ? "Income" : Label(SelectedCategory);
    public Category[] Options => options;
    public bool HasPicker => current.CategoryEditable && confirmedCategory is not null && options.Length > 0;
    public bool CanPick => HasPicker && pending is null && (status.Length == 0 || session.ReadsApplied >= refreshAfter);
    public bool HasPending => pending is not null;
    public bool CanRetry => pending is not null && !saving;
    public string Status => status;

    public string? SelectedCategory
    {
        get => pending?.Category ?? confirmedCategory;
        set
        {
            if (publishing || !CanPick || value is null || value == confirmedCategory || !options.Any(option => option.Id == value))
                return;
            pending = new(Guid.NewGuid().ToString("N"), Id, confirmedCategory!, value, BankOnly);
            _ = SaveAsync();
        }
    }

    public void Apply(Expense data, Category[] currentCategories, string date, string amount, string bankDetail = "")
    {
        current = data;
        categories = currentCategories;
        if (this.bankDetail != bankDetail)
        {
            this.bankDetail = bankDetail;
            Changed(nameof(IsCredit));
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
        var nextOptions = current.CategoryEditable
            ? categories.Where(option => option.Id is not ("savings" or "self_tax")).ToArray()
            : [];
        if (current.CategoryEditable && SelectedCategory is { } selected && !nextOptions.Any(option => option.Id == selected))
            nextOptions = [new(selected, Label(selected)), ..nextOptions];
        var optionsChanged = !options.SequenceEqual(nextOptions);
        if (optionsChanged)
            options = nextOptions;
        UpdateSelection(optionsChanged);
    }

    public async Task SaveAsync()
    {
        if (pending is not { } change || saving || cancellation.IsCancellationRequested)
            return;

        saving = true;
        status = "Saving…";
        UpdateSelection();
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
                    ? "Connection unauthorized." : "Category save could not be confirmed.";
        }
        finally
        {
            saving = false;
            if (!cancellation.IsCancellationRequested)
            {
                if (refresh)
                    refreshAfter = session.ReadsStarted + 1;
                UpdateSelection();
                if (refresh)
                    session.Refresh();
            }
        }
    }

    private string Label(string? id) => categories.FirstOrDefault(option => option.Id == id)?.Label ?? id ?? "Uncategorized";

    private void UpdateSelection(bool optionsChanged = false)
    {
        publishing = true;
        try
        {
            if (optionsChanged)
                Changed(nameof(Options));
            Changed(nameof(SelectedCategory));
            Changed(nameof(CategoryLabel));
            Changed(nameof(Title));
            Changed(nameof(Context));
            Changed(nameof(Status));
            Changed(nameof(HasPicker));
            Changed(nameof(CanPick));
            Changed(nameof(CanRetry));
        }
        finally { publishing = false; }
    }

    private void Changed(string name) => PropertyChanged?.Invoke(this, new(name));
}
