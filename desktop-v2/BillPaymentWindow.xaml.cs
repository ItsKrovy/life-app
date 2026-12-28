using System.ComponentModel;
using System.IO;
using System.Net.Http;
using System.Windows;
using System.Windows.Controls;
using desktop_v2.ViewModels;
using Life.Core;

namespace desktop_v2;

public partial class BillPaymentWindow : Window
{
    private sealed record Choice(string Title, string Detail, BillRow? Bill = null, Transaction? Expense = null);

    private readonly LifeViewModel viewModel;
    private readonly Choice subject;
    private readonly Choice[] options;
    private ExpenseBillPayment? pending;
    private bool saving;
    private bool rejected;

    internal BillPaymentWindow(LifeViewModel viewModel, BillRow bill)
        : this(viewModel, BillChoice(bill), viewModel.Transactions.Where(row => row.CanLinkBill).Select(ExpenseChoice).ToArray()) { }

    internal BillPaymentWindow(LifeViewModel viewModel, TransactionRow expense)
        : this(viewModel, ExpenseChoice(expense), viewModel.Bills.Where(row => row.CanRecordPayment).Select(BillChoice).ToArray()) { }

    private BillPaymentWindow(LifeViewModel viewModel, Choice subject, Choice[] options)
    {
        this.viewModel = viewModel;
        this.subject = subject;
        this.options = options;
        InitializeComponent();
        Title = subject.Bill is null ? "Зарлагыг төлбөртэй холбох" : "Зарлагаар төлсөнд тооцох";
        Subject.Text = subject.Title;
        Summary.Text = subject.Detail;
        SearchLabel.Content = subject.Bill is null ? "_Төлбөр хайх" : "_Зарлага хайх";
        UpdateChoices();
    }

    private static Choice BillChoice(BillRow bill) => new(bill.Description, bill.IsHourly
        ? $"Hourly · {bill.Amount} · Зарлагыг холбоно. Үйлчилгээний үлдэгдлийг тусад нь шинэчилнэ."
        : $"{bill.Date} · {bill.Amount}", Bill: bill);
    private static Choice ExpenseChoice(TransactionRow expense) => new(expense.Title,
        $"{expense.Date} · {expense.Amount} · {expense.CategoryLabel}", Expense: expense.LinkableExpense);

    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = saving;
        base.OnClosing(e);
    }

    private void FilterChoices(object sender, TextChangedEventArgs e) => UpdateChoices();

    private void UpdateChoices()
    {
        if (Choices is null || Empty is null) return;
        var query = Search.Text.Trim();
        var filtered = options.Where(choice => choice.Title.Contains(query, StringComparison.CurrentCultureIgnoreCase)
            || choice.Detail.Contains(query, StringComparison.CurrentCultureIgnoreCase)).ToArray();
        Choices.ItemsSource = filtered;
        Empty.Text = options.Length == 0
            ? subject.Bill is null ? "Холбох төлбөр алга." : "Холбох боломжтой зарлага алга."
            : "Хайлтад тохирох мөр алга.";
        Empty.Visibility = filtered.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private void SelectionChanged(object sender, SelectionChangedEventArgs e) => UpdateControls();

    private void UpdateControls()
    {
        if (Save is null || Choices is null) return;
        Search.IsEnabled = Choices.IsEnabled = !saving && !rejected && pending is null;
        Save.IsEnabled = !saving && !rejected && (pending is not null || Choices.SelectedItem is Choice);
        Cancel.IsEnabled = !saving;
        Save.Content = pending is null ? "Төлсөнд _тооцох" : "_Дахин хадгалах";
    }

    private async void SavePayment(object sender, RoutedEventArgs e)
    {
        if (saving || rejected || Choices.SelectedItem is not Choice chosen) return;
        var bill = (subject.Bill ?? chosen.Bill)?.Editable;
        var expense = subject.Expense ?? chosen.Expense;
        if (bill?.PaymentDue is not { } due || expense?.Date is not { } paidOn) return;
        // Recheck a fresh selection against live updates. Retries keep the original operation ID.
        if (pending is null && !viewModel.CanStartBillPayment(bill))
        {
            rejected = true;
            Status.Text = "Төлбөрийн хуваарь өөрчлөгдсөн байна. Цонхыг хаагаад хуваарийг дахин шалгана уу.";
            UpdateControls();
            return;
        }
        pending ??= new(Guid.NewGuid().ToString("N"), bill.Id, due, expense.Id, expense.Amount, paidOn);
        saving = true;
        Status.Text = "Хадгалж байна…";
        UpdateControls();
        var saved = false;
        try
        {
            await viewModel.SaveExpenseBillPaymentAsync(pending, bill.Fields.Frequency == "hourly");
            saved = true;
        }
        catch (LifeApiException error) when (error.Rejected || error.Unauthorized)
        {
            pending = null;
            rejected = true;
            Status.Text = error.Message;
        }
        catch (Exception error) when (error is LifeApiException or IOException or HttpRequestException or OperationCanceledException)
        {
            Status.Text = "Төлбөрийн холбоосыг баталгаажуулж чадсангүй. Дахин хадгалахыг оролдоно уу.";
        }
        finally
        {
            saving = false;
            UpdateControls();
        }
        if (saved) DialogResult = true;
    }
}
