using System.IO;
using System.Net.Http;
using System.Windows;
using desktop_v2.ViewModels;
using Life.Core;

namespace desktop_v2;

public partial class BankRefundWindow : Window
{
    private readonly LifeViewModel viewModel;
    private readonly TransactionRow row;
    private readonly Transaction original;
    private BankRefundChange? pending;
    private bool saving;

    internal BankRefundWindow(LifeViewModel viewModel, TransactionRow row)
    {
        this.viewModel = viewModel;
        this.row = row;
        original = row.BankTransaction!;
        InitializeComponent();
        DataContext = row;
        var unlink = original.RefundPartnerId is not null;
        Title = unlink ? "Буцаалтын холбоосыг салгах" : "Буцаалттай холбох";
        Prompt.Content = unlink ? "Холбогдсон гүйлгээ" : row.IsCredit ? "Анхны зарлагаа сонгоно уу" : "Буцаан орсон мөнгөө сонгоно уу";
        Explanation.Text = (unlink
            ? "Зарлагад бүртгэсэн худалдан авалтыг нийт зарлагад дахин оруулна."
            : "Ижил дүнтэй бүтэн буцаалтыг холбоно. Худалдан авалт зарлагад бүртгэгдсэн бол нийт зарлагаас хасна.")
            + " Хоёр баримт түүхэнд үлдэнэ. Дансны үлдэгдэл өөрчлөгдөхгүй.";
        var choices = viewModel.Transactions.Where(candidate => candidate.CanManageRefund &&
            candidate.BankTransaction is { } other && BankRefundChange.CanChoose(original, other)).ToArray();
        Choices.ItemsSource = choices;
        if (choices.Length == 0)
        {
            Prompt.Visibility = Choices.Visibility = Save.Visibility = Visibility.Collapsed;
            Status.Text = "Холбох боломжтой ижил дүнтэй гүйлгээ олдсонгүй. Банкны хоёр SMS бүртгэгдсэн эсэхийг шалгана уу.";
            Cancel.Content = "Хаах";
        }
        else if (unlink)
        {
            Choices.SelectedIndex = 0;
            Save.Content = "Холбоосыг салгах";
        }
        Closing += (_, e) => e.Cancel = saving;
    }

    private void SelectionChanged(object sender, RoutedEventArgs e) => Save.IsEnabled = Choices.SelectedItem is TransactionRow;

    private async void SaveClick(object sender, RoutedEventArgs e)
    {
        if (saving || Choices.SelectedItem is not TransactionRow other) return;
        if (pending is null)
        {
            if (!viewModel.Transactions.Contains(row) || !viewModel.Transactions.Contains(other) ||
                row.BankTransaction != original || !row.CanManageRefund || !other.CanManageRefund ||
                other.BankTransaction is not { } target || !BankRefundChange.CanChoose(original, target))
            {
                Status.Text = "Гүйлгээ өөрчлөгдсөн байна. Цонхыг хаагаад дахин сонгоно уу.";
                return;
            }
            pending = BankRefundChange.Create(original, target);
        }
        saving = true;
        Choices.IsEnabled = Save.IsEnabled = Cancel.IsEnabled = false;
        Status.Text = "Хадгалж байна…";
        try
        {
            await row.SaveRefundAsync(pending);
            saving = false;
            DialogResult = true;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            saving = false;
            Cancel.IsEnabled = true;
            Status.Text = error is LifeApiException apiError ? apiError.Message : "Холболтоо шалгаад дахин оролдоно уу.";
            Save.IsEnabled = error is not LifeApiException { Rejected: true };
            Save.Content = "Дахин шалгах";
        }
    }
}
