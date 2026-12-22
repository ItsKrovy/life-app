using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Windows;
using desktop_v2.ViewModels;
using Life.Core;

namespace desktop_v2;

public partial class LoanActionWindow : Window
{
    private sealed record Destination(string Id, string Label, LoanRow? Loan = null);

    private readonly LifeViewModel viewModel;
    private readonly string action;
    private readonly LoanRow? row;
    private readonly bool canSettle;
    private readonly Transaction? expense;
    private FinanceChange? pending;
    private bool saving;

    internal LoanActionWindow(LifeViewModel viewModel, string action, LoanRow? row = null, Transaction? expense = null)
    {
        this.viewModel = viewModel;
        this.action = action;
        this.row = row;
        this.expense = expense;
        canSettle = viewModel.CanSettleLoan;
        InitializeComponent();
        var edit = action == "save-loan";
        var pay = action == "pay-loan" && expense is null;
        var loan = row?.Loan;
        Title = action switch
        {
            "save-loan" => row is null ? "Зээл нэмэх" : "Зээл засах",
            "delete-loan" => "Зээл устгах",
            "pay-loan" => "Зээлийн төлөлт бүртгэх",
            "suggest-loans" => "Зээлийн AI зөвлөмж",
            _ => "Гүйлгээ хуваарилах",
        };
        Heading.Text = Title;
        LoanFields.Visibility = ReminderFields.Visibility = edit ? Visibility.Visible : Visibility.Collapsed;
        MoneyFields.Visibility = edit || pay ? Visibility.Visible : Visibility.Collapsed;
        TargetFields.Visibility = expense is not null ? Visibility.Visible : Visibility.Collapsed;
        Summary.Text = row is not null ? $"{row.Title} · Үлдэгдэл {row.Balance}" : "";
        if (action == "suggest-loans")
        {
            var reference = viewModel.Loans.Where(item => item.IsOpen).Take(25)
                .Select((item, index) => $"{index + 1}. {item.Title} · {item.Balance}");
            Summary.Text = string.Join("\n", reference);
            Save.Content = "_Зөвлөмж авах";
        }
        else if (action == "delete-loan") Save.Content = "_Устгах";
        if (expense is not null)
        {
            var expenseAmount = expense.Bank?.Amount ?? expense.Amount;
            Summary.Text = $"{expense.Note} · {expenseAmount:N2} · {expense.Date}";
            var destinations = new List<Destination>();
            if (expense.LoanLinkable)
                destinations.AddRange(viewModel.Loans.Where(item => item.IsOpen)
                    .Select(item => new Destination(item.Loan.Id, item.LinkLabel, item)));
            if (expense.SavingsLinkable)
                destinations.AddRange(viewModel.SavingsAccounts.Where(item => item.CanTransfer)
                    .Select(item => new Destination(item.Account.Id, $"Хадгаламж · {item.Account.Name}")));
            Target.ItemsSource = destinations;
            Save.IsEnabled = false;
            if (destinations.Count == 0)
                Status.Text = "Төлөгдөөгүй зээл эсвэл идэвхтэй хадгаламжийн данс алга.";
        }
        if (edit)
        {
            LoanName.Text = loan?.Note ?? "";
            Reminder.Text = loan is null ? "7" : loan.ReminderDays?.ToString(CultureInfo.CurrentCulture) ?? "";
            DateLabel.Content = "Төлөх _хугацаа";
        }
        var amount = edit ? loan?.Amount : loan?.Remaining;
        Amount.Text = amount?.ToString("0.##", CultureInfo.CurrentCulture) ?? "";
        ValueDate.SelectedDate = (edit ? loan?.DueDate ?? LifeViewModel.FinanceToday : LifeViewModel.FinanceToday).ToDateTime(TimeOnly.MinValue);
        Loaded += (_, _) => { if (edit) LoanName.Focus(); else if (pay) Amount.Focus(); else if (expense is not null) Target.Focus(); };
    }

    private void DestinationChanged(object sender, System.Windows.Controls.SelectionChangedEventArgs e)
    {
        Partial.IsChecked = false;
        UpdateSettlement();
    }

    private void PaymentModeChanged(object sender, RoutedEventArgs e) => UpdateSettlement();

    private void UpdateSettlement()
    {
        if (expense is null) return;
        Save.IsEnabled = Target.SelectedItem is Destination;
        Save.Content = "_Холбох";
        Partial.Visibility = Visibility.Collapsed;
        Status.Text = Settlement.Text = "";
        if (Target.SelectedItem is not Destination { Loan: { } selected }) return;
        var amount = expense.Bank?.Amount ?? expense.Amount;
        var loan = selected.Loan;
        if (amount < loan.Remaining && canSettle) Partial.Visibility = Visibility.Visible;
        if (amount > loan.Remaining && !canSettle)
        {
            Save.IsEnabled = false;
            Settlement.Text = "Зээлийн дүнг гүйлгээнд тааруулахын тулд серверийг шинэчилнэ үү.";
            return;
        }
        if (amount < loan.Remaining && (Partial.IsChecked == true || !canSettle))
        {
            Settlement.Text = $"Төлөлтийн дараах үлдэгдэл {LifeViewModel.FormatMoney(loan.Remaining - amount, selected.Currency)}";
            return;
        }
        Save.Content = "Холбож _хаах";
        var total = loan.Amount - loan.Remaining + amount;
        Settlement.Text = (total == loan.Amount ? "" :
            $"Зээлийн нийт дүн {LifeViewModel.FormatMoney(loan.Amount, selected.Currency)} → {LifeViewModel.FormatMoney(total, selected.Currency)}. ")
            + "Өмнөх төлөлтүүд хэвээр үлдэнэ. Энэ гүйлгээгээр зээлийг бүрэн төлж хаана.";
    }

    private FinanceChange? ReadChange()
    {
        var id = Guid.NewGuid().ToString("N");
        if (expense is { Date: { } date })
        {
            if (Target.SelectedItem is not Destination target) return null;
            var reference = new ExpenseReference(expense.Id, expense.Bank?.Amount ?? expense.Amount, date);
            if (target.Loan is not { } selectedLoan)
                return new("deposit-expense", id, target.Id, Expense: reference);
            return canSettle && Partial.IsChecked != true
                ? new("settle-loan", id, target.Id, selectedLoan.Loan.Revision, Expense: reference, ExpectedRemaining: selectedLoan.Loan.Remaining)
                : new("pay-loan", id, target.Id, Expense: reference);
        }
        if (action is "suggest-loans" or "delete-loan") return new(action, id, row?.Loan.Id, row?.Loan.Revision);
        if (!decimal.TryParse(Amount.Text, NumberStyles.Number, CultureInfo.CurrentCulture, out var amount)
            || amount is <= 0 or > 1_000_000_000_000m || Math.Round(amount, 2) != amount || ValueDate.SelectedDate is not { } selected)
            return null;
        var day = DateOnly.FromDateTime(selected);
        if (action == "pay-loan") return new(action, id, row?.Loan.Id, Payment: new(amount, day));
        var reminder = Reminder.Text.Trim();
        int? days = null;
        if (reminder.Length > 0)
        {
            if (!int.TryParse(reminder, out var value) || value is < 0 or > 90) return null;
            days = value;
        }
        if (string.IsNullOrWhiteSpace(LoanName.Text)) return null;
        return new(action, id, row?.Loan.Id, row?.Loan.Revision, new(LoanName.Text.Trim(), amount, day, days));
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = saving;
        base.OnClosing(e);
    }

    private async void Submit(object sender, RoutedEventArgs e)
    {
        pending ??= ReadChange();
        if (pending is null)
        {
            Status.Text = "Дүн, огноо болон бусад талбарыг шалгана уу.";
            return;
        }
        saving = true;
        Save.IsEnabled = Cancel.IsEnabled = Fields.IsEnabled = Partial.IsEnabled = false;
        Status.Text = action == "suggest-loans" ? "Зөвлөмж боловсруулж байна…" : "Хадгалж байна…";
        var completed = false;
        try
        {
            var result = await viewModel.SaveFinanceAsync(pending);
            completed = true;
            Status.Text = "";
            if (action == "suggest-loans")
            {
                Recommendation.Text = result ?? "Зөвлөмж ирсэнгүй.";
                Recommendation.Visibility = Visibility.Visible;
                pending = null;
            }
        }
        catch (LifeApiException error) when (error.Rejected || error.Unauthorized)
        {
            pending = null;
            Status.Text = error.Message;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            Status.Text = "Хүсэлтийг баталгаажуулж чадсангүй. Дахин оролдоно уу.";
        }
        finally
        {
            saving = false;
            Save.IsEnabled = Cancel.IsEnabled = true;
            Fields.IsEnabled = Partial.IsEnabled = pending is null || completed;
        }
        if (completed && action != "suggest-loans") DialogResult = true;
    }
}
