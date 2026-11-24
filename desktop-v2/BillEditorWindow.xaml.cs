using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Windows;
using Life.Core;

namespace desktop_v2;

public partial class BillEditorWindow : Window
{
    private readonly EditableBill? original;
    private readonly Func<BillChange, Task> save;
    private BillChange? pending;
    private bool saving;

    internal BillEditorWindow(BillEditing editor, EditableBill? bill, Func<BillChange, Task> save)
    {
        original = bill;
        this.save = save;
        InitializeComponent();
        Title = bill is null ? "Add bill" : "Edit bill";
        var fields = bill?.Fields;
        BillName.Text = fields?.Name ?? "";
        Amount.Text = fields?.Amount.ToString(CultureInfo.CurrentCulture) ?? "";
        var currency = fields?.Currency ?? "MNT";
        Currency.ItemsSource = editor.Currencies.Append(currency).Distinct();
        Currency.SelectedItem = currency;
        Category.ItemsSource = editor.Categories;
        Category.SelectedItem = fields?.Category ?? "Other";
        Frequency.SelectedValue = fields?.Frequency ?? "monthly";
        DueDate.SelectedDate = fields?.NextDue.ToDateTime(TimeOnly.MinValue)
            ?? TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTimeOffset.UtcNow, LifeConnection.TimeZone).Date;
        Autopay.IsChecked = fields?.Autopay ?? false;
        Essential.IsChecked = fields?.Essential ?? false;
        Remarks.Text = fields?.Remarks ?? "";
        Notes.Text = fields?.Notes ?? "";
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = saving;
        base.OnClosing(e);
    }

    private BillChange? ReadChange()
    {
        var expected = original?.Fields;
        if (!decimal.TryParse(Amount.Text, NumberStyles.Number, CultureInfo.CurrentCulture, out var amount) ||
            amount < 0 || (Math.Round(amount, 2) != amount && amount != expected?.Amount))
        {
            Status.Text = "Enter a non-negative amount with up to two decimal places.";
            Amount.Focus();
            return null;
        }
        if (string.IsNullOrWhiteSpace(BillName.Text) || DueDate.SelectedDate is not { } date ||
            Currency.SelectedItem is not string currency || Category.SelectedItem is not string category ||
            Frequency.SelectedValue is not string frequency)
        {
            Status.Text = "Enter a name and choose a due date, currency, category and frequency.";
            return null;
        }

        var fields = new BillFields(BillName.Text.Trim(), amount, currency, category, frequency,
            DateOnly.FromDateTime(date), Autopay.IsChecked == true, Essential.IsChecked == true,
            Remarks.Text.Trim(), Notes.Text.Trim());
        return new(Guid.NewGuid().ToString("N"), original?.Id, expected, fields);
    }

    private async void SaveBill(object sender, RoutedEventArgs e)
    {
        if (saving) return;
        var change = pending ??= ReadChange();
        if (change is null) return;
        saving = true;
        Fields.IsEnabled = Save.IsEnabled = Cancel.IsEnabled = false;
        Status.Text = "Saving…";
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
            Status.Text = "The save could not be confirmed. Retry this save or refresh the bills before entering it again.";
        }
        finally
        {
            saving = false;
            Save.IsEnabled = Cancel.IsEnabled = true;
            Fields.IsEnabled = pending is null;
            Save.Content = pending is null ? "_Save bill" : "_Retry save";
        }
        if (saved) DialogResult = true;
    }
}
