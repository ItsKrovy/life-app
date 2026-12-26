using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Text.Json;
using System.Windows;
using desktop_v2.ViewModels;
using Life.Core;

namespace desktop_v2;

public partial class SavingsSuggestionsWindow : Window
{
    private readonly LifeViewModel viewModel;
    private readonly CancellationTokenSource lifetime = new();
    private readonly PlanState current = new();
    private readonly PlanState future = new();
    private bool generating;
    private bool saving;
    private bool closed;
    private bool IsFuture => FutureMode.IsChecked == true;
    private PlanState Selected => IsFuture ? future : current;

    internal SavingsSuggestionsWindow(LifeViewModel viewModel)
    {
        this.viewModel = viewModel;
        current.Saved = viewModel.CurrentSavingsPlan;
        InitializeComponent();
        try
        {
            if (viewModel.ReadFutureSalaryPlan() is { } saved)
            {
                future.Saved = saved.Plan;
                Salary.Text = saved.Salary.ToString("0.##", CultureInfo.CurrentCulture);
            }
        }
        catch (LifeApiException error) { future.Status = error.Message; }
        CurrentMode.IsChecked = true;
        viewModel.PropertyChanged += SnapshotChanged;
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = saving;
        base.OnClosing(e);
    }

    protected override void OnClosed(EventArgs e)
    {
        viewModel.PropertyChanged -= SnapshotChanged;
        closed = true;
        lifetime.Cancel();
        lifetime.Dispose();
        base.OnClosed(e);
    }

    private void SnapshotChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(LifeViewModel.SavingsAccounts))
        {
            current.Saved = viewModel.CurrentSavingsPlan;
            UpdateView();
        }
    }

    private void CopyNumber(object sender, RoutedEventArgs e)
    {
        if (sender is not FrameworkElement { DataContext: AllocationRow { Number: { } number } }) return;
        try
        {
            Clipboard.SetText(number);
            CopyStatus.Text = "Дансны дугаарыг хууллаа.";
        }
        catch (System.Runtime.InteropServices.ExternalException)
        {
            CopyStatus.Text = "Дансны дугаарыг хуулж чадсангүй. Дахин оролдоно уу.";
        }
    }

    private void SwitchMode(object sender, RoutedEventArgs e) => UpdateView();

    private void SalaryEdited(object sender, System.Windows.Controls.TextChangedEventArgs e)
    {
        if (!IsFuture || (future.Preview is null && future.Status.Length == 0)) return;
        future.Preview = null;
        future.Status = "";
        UpdateView();
    }

    private async void GenerateSuggestion(object sender, RoutedEventArgs e)
    {
        if (generating || saving) return;
        var state = Selected;
        decimal? futureSalary = null;
        if (IsFuture)
        {
            if (!decimal.TryParse(Salary.Text, NumberStyles.Number, CultureInfo.CurrentCulture, out var amount)
                || amount is <= 0 or > 1_000_000_000_000m || Math.Round(amount, 2) != amount)
            {
                state.Status = "Тэгээс их, бутархайн 2 хүртэл оронтой цэвэр цалин оруулна уу.";
                UpdateView();
                Salary.Focus();
                return;
            }
            futureSalary = amount;
        }
        state.Preview = null;
        state.RetrySave = false;
        generating = true;
        state.Status = "Зөвлөмж боловсруулж байна…";
        UpdateView();
        try
        {
            var result = await viewModel.SuggestSavingsAsync(lifetime.Token, futureSalary);
            if (closed) return;
            var preview = result.Recommendation.Deserialize<SavingsPlan>(LifeJson.Options);
            if (preview?.Allocations is not { Length: > 0 })
                throw new LifeApiException("Серверээс хадгаламжийн бүрэн зөвлөмж ирсэнгүй.");
            state.Preview = new(result, preview, Guid.NewGuid().ToString("N"));
            state.Status = "";
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException or JsonException)
        {
            if (!closed)
                state.Status = error is LifeApiException ? error.Message : "Хадгаламжийн зөвлөмж авч чадсангүй. Дахин оролдоно уу.";
        }
        finally
        {
            generating = false;
            if (!closed) UpdateView();
        }
    }

    private async void SaveSuggestion(object sender, RoutedEventArgs e)
    {
        var state = Selected;
        if (saving || generating || state.Preview is not { } pending) return;
        saving = true;
        state.Status = "Төлөвлөгөөг хадгалж байна…";
        UpdateView();
        try
        {
            await viewModel.SaveSavingsPlanAsync(pending.OperationId, pending.Draft, pending.Plan, lifetime.Token);
            state.Saved = pending.Plan;
            state.Preview = null;
            state.Status = IsFuture ? "Ирэх цалингийн төлөвлөгөөг энэ компьютерт хадгаллаа." : "Одоогийн мөчлөгийн төлөвлөгөөг хадгаллаа.";
        }
        catch (LifeApiException error) when (error.Rejected)
        {
            state.Preview = null;
            state.Status = error.Message;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            state.Status = error is LifeApiException ? error.Message : "Төлөвлөгөө хадгалагдсан эсэхийг баталгаажуулж чадсангүй. Холбогдоод дахин оролдоно уу.";
            state.RetrySave = true;
        }
        finally
        {
            saving = false;
            UpdateView();
        }
    }

    private void UpdateView()
    {
        var state = Selected;
        var busy = saving || generating;
        ModeSelector.IsEnabled = Salary.IsEnabled = Generate.IsEnabled = !busy;
        Save.IsEnabled = !busy && state.Preview is not null;
        Cancel.IsEnabled = !saving;
        SalaryField.Visibility = IsFuture ? Visibility.Visible : Visibility.Collapsed;
        ModeHelp.Text = IsFuture
            ? "Ирэх цалингаа хэрхэн хуваарилахаа тооцоолно уу. Зөвхөн ирэх мөчлөгт төлөх зээлийн үлдэгдлийг тооцно."
            : "Одоогийн мөчлөгт шилжүүлэх дүнгээ төлөвлөнө үү. Зөвхөн энэ мөчлөгт төлөх зээлийн үлдэгдлийг тооцно.";
        Save.Content = state.RetrySave && state.Preview is not null ? "_Дахин хадгалах" : IsFuture ? "Энэ компьютерт _хадгалах" : "Төлөвлөгөө _хадгалах";
        Status.Text = state.Status;
        ShowPlan(state.Preview?.Plan ?? state.Saved, state.Preview is not null ? "Санал болгосон төлөвлөгөө" : "Хадгалсан төлөвлөгөө");
    }

    private void ShowPlan(SavingsPlan? plan, string heading)
    {
        CopyStatus.Text = "";
        PlanPanel.Visibility = plan is null ? Visibility.Collapsed : Visibility.Visible;
        if (plan is null) return;
        PlanHeading.Text = heading;
        Period.Text = $"{plan.StartDate} – {plan.EndDate}";
        Summary.Text = plan.Summary;
        var rows = plan.Allocations ?? [];
        var total = rows.Sum(row => row.Amount);
        Budget.Text = string.Join(" · ", new[]
        {
            $"Шилжүүлэх дүн {LifeViewModel.SavingsMoney(total)}",
            IsFuture ? BudgetAmount("Цэвэр цалин", plan.AvailableCash) : null,
            BudgetAmount("Шилжүүлгийн дараах үлдэгдэл", plan.AvailableCash - total),
            BudgetAmount("Тогтмол зардал", plan.Commitments),
            BudgetAmount("Амьжиргааны зардал", plan.LivingCosts),
            BudgetAmount("Цалин хүртэлх нөөц", plan.Buffer),
        }.OfType<string>());
        Allocations.ItemsSource = rows.Select(row =>
        {
            var name = row.Name ?? plan.Accounts?.FirstOrDefault(account => account.Id == row.AccountId)?.Name ?? row.AccountId;
            var reason = row.Reason;
            if (row.AccountId == SavingsAccount.RetirementId && plan.RetirementImpact is { } impact)
                reason += $"\nТэтгэврийн хадгаламжийн тооцоолсон үлдэгдэл {LifeViewModel.SavingsMoney(impact.BalanceWithTransfer)} " +
                    $"({LifeViewModel.SavingsMoney(impact.BalanceWithTransfer - impact.BalanceWithoutTransfer)}-өөр нэмэгдэнэ).";
            return new AllocationRow(name, viewModel.SavingsNumber(row.AccountId), LifeViewModel.SavingsMoney(row.Amount), reason);
        }).ToArray();
    }

    private static string? BudgetAmount(string label, decimal? amount) =>
        amount is { } value ? $"{label} {LifeViewModel.SavingsMoney(value)}" : null;

    private sealed class PlanState
    {
        public SavingsPlan? Saved { get; set; }
        public PlanPreview? Preview { get; set; }
        public bool RetrySave { get; set; }
        public string Status { get; set; } = "";
    }

    private sealed record PlanPreview(SavingsDraft Draft, SavingsPlan Plan, string OperationId);
    private sealed record AllocationRow(string Name, string? Number, string Amount, string Reason);
}
