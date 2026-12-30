using System.IO;
using System.Net.Http;
using System.Windows;
using desktop_v2.ViewModels;
using Life.Core;

namespace desktop_v2;

public partial class TransactionDetailsWindow : Window
{
    private readonly Transaction? expense;
    private ExpenseSourceChange? pending;
    private bool saving;

    internal TransactionDetailsWindow(TransactionRow row)
    {
        InitializeComponent();
        DataContext = row;
        expense = row.SourceExpense;
        if (expense is null) return;
        SourceFields.Visibility = Visibility.Visible;
        DifferentSource.IsChecked = expense.DifferentSource;
        Closing += (_, e) => e.Cancel = saving;
    }

    private void SourceChanged(object sender, RoutedEventArgs e)
    {
        SaveSource.IsEnabled = DifferentSource.IsChecked != expense?.DifferentSource;
        CloseButton.IsDefault = !SaveSource.IsEnabled;
        SaveSource.IsDefault = SaveSource.IsEnabled;
    }

    private async void SaveSourceClick(object sender, RoutedEventArgs e)
    {
        if (saving || expense?.Date is null) return;
        pending ??= new(Guid.NewGuid().ToString("N"), expense.Id, expense.Amount, expense.Date, DifferentSource.IsChecked == true);
        saving = true;
        DifferentSource.IsEnabled = SaveSource.IsEnabled = CloseButton.IsEnabled = false;
        Status.Text = "Хадгалж байна…";
        try
        {
            await ((TransactionRow)DataContext).SaveSourceAsync(pending);
            saving = false;
            DialogResult = true;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            saving = false;
            CloseButton.IsEnabled = true;
            Status.Text = error is LifeApiException apiError ? apiError.Message : "Холболтоо шалгаад дахин оролдоно уу.";
            SaveSource.IsEnabled = error is not LifeApiException { Rejected: true };
            SaveSource.Content = "Дахин шалгах";
        }
    }
}
