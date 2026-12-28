using Life.Core;
using System.Windows;
using System.Windows.Controls;

namespace desktop_v2;

public partial class BankSwitchWindow : Window
{
    private readonly Spend spend;
    private readonly Func<BankSwitchCommand, Task> save;

    internal BankSwitchWindow(Spend spend, Func<BankSwitchCommand, Task> save)
    {
        InitializeComponent();
        this.spend = spend;
        this.save = save;
        var state = spend.BankSwitch;
        var start = state is null or { Status: "reverted" };
        var ready = state is { Status: "pending", Outgoing: not null, Incoming: not null };
        Summary.Text = state?.Summary() ?? "Банк солих · Одоогийн мөчлөг хэвээр үлдэнэ.";
        Prepare.Visibility = start ? Visibility.Visible : Visibility.Collapsed;
        Correction.Visibility = state?.Status == "pending" ? Visibility.Visible : Visibility.Collapsed;
        ReceiptSender.SelectedIndex = state?.Sender == "132525" ? 0 : 1;
        ReceiptSender.IsEnabled = state?.Incoming is null;
        if (state?.Correction is { } corrected)
        {
            ReviewText.Text = "TDB-ийн боломжит үлдэгдэл 0 ₮. Түгжсэн дүн, шимтгэл, Голомтын үлдэгдлийг шалгасан.";
            Transferred.Text = corrected.Transfer.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
            Remaining.Text = corrected.TdbHeld.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
            ActualFee.Text = corrected.Fee.ToString("0.00", System.Globalization.CultureInfo.InvariantCulture);
            ReceiptTime.Text = corrected.ReceiptMinute?.Replace('T', ' ') ?? "";
        }
        Confirm.Visibility = ready ? Visibility.Visible : Visibility.Collapsed;
        Submit.Content = start ? "Нөөцлөөд эхлүүлэх" : "Шилжилтийг батлах";
        Submit.Visibility = start || ready ? Visibility.Visible : Visibility.Collapsed;
        Undo.Visibility = start ? Visibility.Collapsed : Visibility.Visible;
        if (state?.Status == "completed")
            Instructions.Text = "Android дээр зөвхөн TDB-г зөвшөөрсөн илгээгчдийн жагсаалтаас хасаад хадгална уу.";
        if (state?.Status == "pending")
        {
            Instructions.Text = ready
                ? "Банкны аппдаа хоёр дансны үлдэгдэл, шимтгэл болон зөрүүг нягтлаад батална уу."
                : state.ExpiresAt < DateTimeOffset.UtcNow
                    ? "Шилжүүлэг хийх хугацаа дууссан. Мөнгө бүү шилжүүлээрэй. Өмнө нь шилжүүлсэн бол хоёр SMS-ээ шалгана уу."
                    : $"Android дээр TDB болон {state.Sender}-г зөвшөөрнө үү. Мөнгөө шилжүүлсэн бол дахин бүү илгээгээрэй.";
            if (!ready) Notice.Text = "Хоёр SMS ирсэн ч ✓ гараагүй бол Android дээр “Хоёр SMS шалгах” товчийг дарна уу. Хугацаа, илгээгч эсвэл дүн зөрвөл “Шилжүүлсэн дүнг засах” хэсэгт тулгана уу.";
        }
    }

    private async void Send(object sender, RoutedEventArgs e)
    {
        try
        {
            var command = new BankSwitchCommand("undo", Guid.NewGuid().ToString("N"), spend.BankSwitchCycleId!, spend.BankSwitch?.Id,
                CorrectionId: spend.BankSwitch?.Correction?.Id);
            if (sender == Undo)
            {
                if (MessageBox.Show(this, "Life-ийн өмнөх банкны тохиргоог сэргээх үү? Бодит шилжүүлэг буцахгүй.",
                    Title, MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No) != MessageBoxResult.Yes) return;
            }
            else if (sender == Correct)
            {
                command = command with { Action = "correct", Transfer = BankSwitchCommand.ReadAmount(Transferred.Text),
                    ReceiptMinute = BankSwitchCommand.ReadReceiptMinute(ReceiptTime.Text),
                    Sender = (string)((ComboBoxItem)ReceiptSender.SelectedItem).Content,
                    TdbHeld = BankSwitchCommand.ReadAmount(Remaining.Text), Fee = BankSwitchCommand.ReadAmount(ActualFee.Text) };
            }
            else if (Prepare.IsVisible)
            {
                if (SenderId.SelectedItem is not ComboBoxItem item) throw new FormatException("SMS илгээгчийг сонгоно уу.");
                command = command with { Action = "start", Tdb = BankSwitchCommand.ReadAmount(Tdb.Text),
                    Opening = BankSwitchCommand.ReadAmount(Opening.Text), Fee = BankSwitchCommand.ReadAmount(Fee.Text),
                    Sender = (string)item.Content };
            }
            else
            {
                if (Checked.IsChecked != true) throw new FormatException("Хоёр банкны үлдэгдлийг шалгана уу.");
                command = command with { Action = "confirm", Available = BankSwitchCommand.ReadAmount(Available.Text) };
            }
            Actions.IsEnabled = Correct.IsEnabled = false;
            Notice.Text = "Хадгалж байна…";
            await save(command);
            if (IsVisible) DialogResult = true;
        }
        catch (Exception error)
        {
            Notice.Text = error is FormatException or LifeApiException ? error.Message : "Сүлжээгээ шалгаж, төлөвийг шинэчилнэ үү.";
        }
        finally { Actions.IsEnabled = Correct.IsEnabled = true; }
    }
}
