using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Windows;
using desktop_v2.ViewModels;
using Life.Core;

namespace desktop_v2;

public partial class SalaryEditorWindow : Window
{
    private readonly LifeViewModel viewModel;
    private readonly SalaryEntry? entry;
    private readonly SalaryRate? rate;
    private readonly DocumentVersion? version;
    private readonly bool receive;
    private readonly string id;
    private CancellationTokenSource? preview;
    private SalaryChange? pending;
    private bool saving;

    internal SalaryEditorWindow(LifeViewModel viewModel, SalaryLog log, SalaryEntry? entry, bool receive)
    {
        this.viewModel = viewModel;
        this.entry = entry;
        this.receive = receive;
        id = entry?.Id ?? Guid.NewGuid().ToString("N");
        version = log.Version;
        rate = receive ? entry?.IncomeRate : log.IncomeRate ?? entry?.IncomeRate;
        InitializeComponent();
        Title = receive ? $"{entry!.Month} · Цалин хүлээн авсан" : entry is null ? "Цалин нэмэх" : "Цалингийн тооцоог засах";
        Help.Text = receive ? "Дансанд орсон дүнг шалгана уу. Баталгаажуулсны дараа энэ бүртгэлийг засах боломжгүй."
            : "Нийт цалингаас 15% татвар, шилжүүлгийн 10 USD шимтгэл хасаж тооцно.";
        Period.Visibility = receive ? Visibility.Collapsed : Visibility.Visible;
        Month.Text = entry?.Month ?? LifeViewModel.FinanceToday.ToString("yyyy-MM", CultureInfo.InvariantCulture);
        AmountLabel.Content = receive ? "Хүлээн авсан _дүн (₮)" : "Нийт _цалин (USD)";
        Save.Content = receive ? "Бүртгэж _түгжих" : "_Хадгалах";
        Save.IsDefault = !receive;
        Rate.Text = rate is null ? "USD авах ханш байхгүй тул зөвхөн USD дүнг харуулна."
            : $"{(receive || log.IncomeRate is null ? "Хадгалсан ханш" : "TDB · Бэлэн бус авах ханш")} · 1 USD = {rate.Rate:#,##0.####} ₮ · {rate.Date}";
        if (receive) Estimate.Text = SalaryRow.FormatEstimate(entry!.EstimatedUsd, entry.EstimatedMnt);
        else Amount.Text = entry?.GrossUsd.ToString("0.##", CultureInfo.CurrentCulture) ?? "";
        Month.TextChanged += (_, _) => UpdateDraft();
        Amount.TextChanged += (_, _) => UpdateDraft();
        Loaded += (_, _) => { Amount.Focus(); Amount.SelectAll(); UpdateDraft(); };
        Closed += (_, _) => preview?.Cancel();
    }

    private void ChangeMonth(object sender, RoutedEventArgs e)
    {
        var month = SalaryDraft.ValidMonth(Month.Text)
            ? DateOnly.ParseExact(Month.Text + "-01", "yyyy-MM-dd", CultureInfo.InvariantCulture) : LifeViewModel.FinanceToday;
        var direction = ((FrameworkElement)sender).Tag as string == "-1" ? -1 : 1;
        if (direction < 0 && month is { Year: 1000, Month: 1 } || direction > 0 && month is { Year: 9999, Month: 12 }) return;
        Month.Text = month.AddMonths(direction).ToString("yyyy-MM", CultureInfo.InvariantCulture);
    }

    private async void UpdateDraft()
    {
        preview?.Cancel();
        Save.IsEnabled = false;
        Status.Text = "";
        if (!receive) Estimate.Text = "—";
        if (!SalaryDraft.ValidMonth(Month.Text))
        {
            Status.Text = "Сарыг yyyy-MM хэлбэрээр оруулна уу.";
            return;
        }
        if (!SalaryDraft.TryAmount(Amount.Text, out var amount))
        {
            if (Amount.Text.Length > 0) Status.Text = "Сөрөг бус дүнг бутархайн хоёр хүртэл оронтой оруулна уу.";
            return;
        }
        Save.IsEnabled = true;
        if (receive) return;
        using var request = new CancellationTokenSource();
        preview = request;
        try
        {
            await Task.Delay(350, request.Token);
            Estimate.Text = "Тооцоолж байна…";
            var result = await viewModel.PreviewSalaryAsync(new(id, Month.Text, amount, rate, null), request.Token);
            if (!request.IsCancellationRequested) Estimate.Text = SalaryRow.FormatEstimate(result.NetUsd, result.NetMnt);
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            if (!request.IsCancellationRequested)
            {
                Estimate.Text = "Тооцоог харуулж чадсангүй.";
                if (error is LifeApiException { Rejected: true }) { Status.Text = error.Message; Save.IsEnabled = false; }
            }
        }
        finally { if (preview == request) preview = null; }
    }

    private async void Submit(object sender, RoutedEventArgs e)
    {
        if (saving || !SalaryDraft.TryAmount(Amount.Text, out var amount) || !SalaryDraft.ValidMonth(Month.Text)) return;
        preview?.Cancel();
        pending ??= new(receive ? "receive" : entry is null ? "add" : "edit", Guid.NewGuid().ToString("N"), version,
            new(id, Month.Text, receive ? entry!.GrossUsd : amount, rate,
                receive ? new(amount, DateTimeOffset.UtcNow.ToString("O", CultureInfo.InvariantCulture)) : null));
        saving = true;
        Fields.IsEnabled = Save.IsEnabled = Cancel.IsEnabled = false;
        Status.Text = "Хадгалж байна…";
        try
        {
            await viewModel.SaveSalaryAsync(pending);
            saving = false;
            DialogResult = true;
        }
        catch (LifeApiException error) when (error.Rejected)
        {
            Status.Text = error.Message;
            pending = null;
            Fields.IsEnabled = Save.IsEnabled = !error.Conflict;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            Status.Text = error is LifeApiException ? error.Message : "Хадгалсан эсэхийг баталгаажуулж чадсангүй.";
            Save.Content = "_Дахин оролдох";
            Save.IsEnabled = true;
        }
        finally { saving = false; Cancel.IsEnabled = true; }
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        base.OnClosing(e);
        if (saving) e.Cancel = true;
    }
}
