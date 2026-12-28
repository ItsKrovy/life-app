using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Windows;
using Life.Core;

namespace desktop_v2;

public partial class BillEditorWindow : Window
{
    private static readonly Dictionary<string, string> CategoryLabels = new()
    {
        ["Utilities"] = "Ахуйн үйлчилгээ",
        ["Internet & phone"] = "Интернэт, утас",
        ["Entertainment"] = "Үзвэр үйлчилгээ",
        ["Software"] = "Программ хангамж",
        ["Home"] = "Гэр ахуй",
        ["Other"] = "Бусад",
    };

    private readonly EditableBill? original;
    private readonly Func<BillChange, Task> save;
    private BillChange? pending;
    private bool saving;
    private string observedAt = "";

    internal BillEditorWindow(BillEditing editor, EditableBill? bill, Func<BillChange, Task> save)
    {
        original = bill;
        this.save = save;
        InitializeComponent();
        Title = bill is null ? "Төлбөр нэмэх" : "Төлбөр засах";
        var fields = bill?.Fields;
        BillName.Text = fields?.Name ?? "";
        Amount.Text = fields?.Amount.ToString(CultureInfo.CurrentCulture) ?? "";
        var currency = fields?.Currency ?? "MNT";
        Currency.ItemsSource = editor.Currencies.Append(currency).Distinct();
        Currency.SelectedItem = currency;
        Category.ItemsSource = editor.Categories.Select(category =>
            KeyValuePair.Create(category, CategoryLabels.GetValueOrDefault(category, category)));
        Category.SelectedValue = fields?.Category ?? "Other";
        Frequency.SelectedValue = fields?.Frequency ?? "monthly";
        DueDate.SelectedDate = fields?.NextDue.ToDateTime(TimeOnly.MinValue)
            ?? TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, LifeConnection.TimeZone).Date;
        Autopay.IsChecked = fields?.Autopay ?? false;
        Essential.IsChecked = fields?.Essential ?? false;
        Remarks.Text = fields?.Remarks ?? "";
        Notes.Text = fields?.Notes ?? "";
        if (fields is { Frequency: "hourly", HourlyCredit: { } credit })
        {
            Title = "Hourly төлбөр засах";
            AmountLabel.Content = "Нөхөх _дүн";
            ScheduleFields.Visibility = Autopay.Visibility = RemarksLabel.Visibility = Remarks.Visibility = Visibility.Collapsed;
            HourlyFields.Visibility = Visibility.Visible;
            Rate.Text = credit.Rate;
            Threshold.Text = credit.Threshold;
            Balance.Text = credit.Balance;
            ShowObservation(credit.ObservedAt);
            Balance.TextChanged += RefreshObservation;
            if (bill?.ProjectedCredit is { } projected)
            {
                var time = TimeZoneInfo.ConvertTimeBySystemTimeZoneId(projected.ObservedAt, LifeConnection.TimeZone);
                Projection.Text = FormattableString.Invariant($"Нөхөлт тооцсон үлдэгдэл · {projected.Balance} {currency} · {time:yyyy'/'M'/'d HH:mm} (Улаанбаатар)");
                Projection.Visibility = Visibility.Visible;
                Rate.TextChanged += (_, _) => Projection.Visibility = Visibility.Collapsed;
                Currency.SelectionChanged += (_, _) => Projection.Visibility = Visibility.Collapsed;
            }
        }
    }

    private void RefreshObservation(object sender, RoutedEventArgs e) =>
        ShowObservation(DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture));

    private void ShowObservation(string instant)
    {
        Projection.Visibility = Visibility.Collapsed;
        observedAt = instant;
        if (DateTimeOffset.TryParse(instant, CultureInfo.InvariantCulture, DateTimeStyles.None, out var date))
        {
            var time = TimeZoneInfo.ConvertTimeBySystemTimeZoneId(date, LifeConnection.TimeZone);
            Observed.Text = FormattableString.Invariant($"Үлдэгдэл харсан цаг · {time:yyyy'/'M'/'d HH:mm} (Улаанбаатар)");
        }
    }

    private static bool ValidNumber(string text, out decimal value)
    {
        return decimal.TryParse(text, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint,
            CultureInfo.InvariantCulture, out value) && Regex.IsMatch(text, @"^-?(?:[0-9]{1,12}(?:\.[0-9]{1,12})?|\.[0-9]{1,12})$");
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = saving;
        base.OnClosing(e);
    }

    private BillChange? ReadChange()
    {
        var expected = original?.Fields;
        var hourly = expected?.Frequency == "hourly";
        if (!decimal.TryParse(Amount.Text, NumberStyles.Number, CultureInfo.CurrentCulture, out var amount) ||
            amount < 0 || (Math.Round(amount, 2) != amount && amount != expected?.Amount))
        {
            Status.Text = "Тэгээс багагүй, бутархайн 2 хүртэл оронтой дүн оруулна уу.";
            Amount.Focus();
            return null;
        }
        var frequency = hourly ? "hourly" : Frequency.SelectedValue as string;
        if (string.IsNullOrWhiteSpace(BillName.Text) || DueDate.SelectedDate is not { } date ||
            Currency.SelectedItem is not string currency || Category.SelectedValue is not string category ||
            frequency is null)
        {
            Status.Text = hourly ? "Нэр оруулаад валют, ангиллыг сонгоно уу."
                : "Нэр оруулаад төлөх огноо, валют, ангилал, давтамжийг сонгоно уу.";
            return null;
        }

        HourlyCredit? credit = null;
        if (hourly)
        {
            static string Number(string text) => text.Trim().Replace(',', '.');
            credit = new(Number(Balance.Text), Number(Threshold.Text), Number(Rate.Text), observedAt);
            if (amount <= 0 || !ValidNumber(credit.Rate, out var rate) || rate <= 0 ||
                !ValidNumber(credit.Threshold, out var threshold) || threshold < 0 || !ValidNumber(credit.Balance, out _))
            {
                Status.Text = "Нөхөх дүн, цагийн үнэ тэгээс их, босго тэгээс багагүй байна. Үлдэгдэл, босго, цагийн үнийг бутархайн 12 хүртэл оронтой оруулна уу.";
                return null;
            }
        }
        var fields = new BillFields(BillName.Text.Trim(), amount, currency, category, frequency,
            DateOnly.FromDateTime(date), Autopay.IsChecked == true, Essential.IsChecked == true,
            Remarks.Text.Trim(), Notes.Text.Trim(), credit);
        return new(Guid.NewGuid().ToString("N"), original?.Id, expected, fields);
    }

    private async void SaveBill(object sender, RoutedEventArgs e)
    {
        if (saving) return;
        var change = pending ??= ReadChange();
        if (change is null) return;
        saving = true;
        Fields.IsEnabled = Save.IsEnabled = Cancel.IsEnabled = false;
        Status.Text = "Хадгалж байна…";
        var saved = false;
        try
        {
            await save(change);
            saved = true;
        }
        catch (LifeApiException error) when (error.Rejected || error.Unauthorized)
        {
            pending = null;
            Status.Text = error.Message;
        }
        catch (Exception error) when (error is LifeApiException or IOException or HttpRequestException or OperationCanceledException)
        {
            Status.Text = "Хадгалалтыг баталгаажуулж чадсангүй. Дахин оролдох эсвэл төлбөрийн жагсаалтыг шинэчилнэ үү.";
        }
        finally
        {
            saving = false;
            Save.IsEnabled = Cancel.IsEnabled = true;
            Fields.IsEnabled = pending is null;
            Save.Content = pending is null ? "Төлбөр _хадгалах" : "_Дахин хадгалах";
        }
        if (saved) DialogResult = true;
    }
}
