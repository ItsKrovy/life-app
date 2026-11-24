using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Windows;
using desktop_v2.ViewModels;
using Life.Core;

namespace desktop_v2;

public partial class SavingsTransferWindow : Window
{
    private readonly LifeViewModel viewModel;
    private readonly SavingsAccount account;
    private readonly bool withdraw;
    private SavingsTransfer? pending;
    private bool saving;

    internal SavingsTransferWindow(LifeViewModel viewModel, SavingsAccount account, bool withdraw)
    {
        this.viewModel = viewModel;
        this.account = account;
        this.withdraw = withdraw;
        InitializeComponent();
        Title = withdraw ? "Withdraw savings" : "Deposit savings";
        Heading.Text = withdraw ? $"Withdraw from {account.Name}" : $"Deposit into {account.Name}";
        BalanceText.Text = $"Balance {LifeViewModel.SavingsMoney(account.Balance)}";
        ValueDate.SelectedDate = TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, LifeConnection.TimeZone).Date;
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = saving;
        base.OnClosing(e);
    }

    private async void SaveTransfer(object sender, RoutedEventArgs e)
    {
        if (saving) return;
        if (pending is null)
        {
            if (!decimal.TryParse(Amount.Text, NumberStyles.Number, CultureInfo.CurrentCulture, out var amount)
                || amount is <= 0 or > 1_000_000_000_000m || Math.Round(amount, 2) != amount
                || ValueDate.SelectedDate is not { } date)
            {
                Status.Text = "Enter a positive amount with up to two decimal places and choose a date.";
                return;
            }
            pending = new(Guid.NewGuid().ToString("N"), account.Id, withdraw ? -amount : amount,
                DateOnly.FromDateTime(date), Note.Text.Trim());
        }

        saving = true;
        Fields.IsEnabled = Save.IsEnabled = Cancel.IsEnabled = false;
        Status.Text = "Saving…";
        var saved = false;
        try
        {
            await viewModel.TransferSavingsAsync(pending, CancellationToken.None);
            saved = true;
        }
        catch (LifeApiException error) when (error.Rejected || error.Unauthorized)
        {
            pending = null;
            Status.Text = error.Message;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            Status.Text = "The transfer could not be confirmed. Retry this save or check the account balance before recording it again.";
        }
        finally
        {
            saving = false;
            Save.IsEnabled = Cancel.IsEnabled = true;
            Fields.IsEnabled = pending is null;
            Save.Content = pending is null ? "_Save" : "_Retry save";
        }
        if (saved) DialogResult = true;
    }
}
