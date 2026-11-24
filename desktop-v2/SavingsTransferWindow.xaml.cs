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
        Title = withdraw ? "Хадгаламжаас зарлага гаргах" : "Хадгаламжид орлого нэмэх";
        Heading.Text = withdraw ? $"Зарлага гаргах · {account.Name}" : $"Орлого нэмэх · {account.Name}";
        BalanceText.Text = $"Үлдэгдэл {LifeViewModel.SavingsMoney(account.Balance)}";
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
                Status.Text = "Тэгээс их, бутархайн 2 хүртэл оронтой дүн оруулаад огноогоо сонгоно уу.";
                return;
            }
            pending = new(Guid.NewGuid().ToString("N"), account.Id, withdraw ? -amount : amount,
                DateOnly.FromDateTime(date), Note.Text.Trim());
        }

        saving = true;
        Fields.IsEnabled = Save.IsEnabled = Cancel.IsEnabled = false;
        Status.Text = "Хадгалж байна…";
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
            Status.Text = "Гүйлгээг баталгаажуулж чадсангүй. Дахин хадгалах эсвэл дансны үлдэгдлээ шалгана уу.";
        }
        finally
        {
            saving = false;
            Save.IsEnabled = Cancel.IsEnabled = true;
            Fields.IsEnabled = pending is null;
            Save.Content = pending is null ? "_Хадгалах" : "_Дахин хадгалах";
        }
        if (saved) DialogResult = true;
    }
}
