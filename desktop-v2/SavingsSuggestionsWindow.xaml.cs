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
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        e.Cancel = saving;
        base.OnClosing(e);
    }

    protected override void OnClosed(EventArgs e)
    {
        closed = true;
        lifetime.Cancel();
        lifetime.Dispose();
        base.OnClosed(e);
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
                state.Status = "Enter a take-home salary greater than zero, with up to two decimal places.";
                UpdateView();
                Salary.Focus();
                return;
            }
            futureSalary = amount;
        }
        state.Preview = null;
        state.RetrySave = false;
        generating = true;
        state.Status = "Preparing your suggestion…";
        UpdateView();
        try
        {
            var result = await viewModel.SuggestSavingsAsync(lifetime.Token, futureSalary);
            if (closed) return;
            var preview = result.Recommendation.Deserialize<SavingsPlan>(LifeJson.Options);
            if (preview?.Allocations is not { Length: > 0 })
                throw new LifeApiException("The server did not return a complete savings recommendation.");
            state.Preview = new(result, preview, Guid.NewGuid().ToString("N"));
            state.Status = "";
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException or JsonException)
        {
            if (!closed)
                state.Status = error is LifeApiException ? error.Message : "Could not get a savings suggestion. Try again.";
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
        state.Status = "Saving your plan…";
        UpdateView();
        try
        {
            await viewModel.SaveSavingsPlanAsync(pending.OperationId, pending.Draft, pending.Plan, lifetime.Token);
            state.Saved = pending.Plan;
            state.Preview = null;
            state.Status = IsFuture ? "Future salary plan saved on this PC." : "Current-cycle plan saved.";
        }
        catch (LifeApiException error) when (error.Rejected)
        {
            state.Preview = null;
            state.Status = error.Message;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            state.Status = error is LifeApiException ? error.Message : "Could not confirm the plan save. Retry when connected.";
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
        ModeHelp.Text = IsFuture ? "Estimate a split for your next paycheck." : "Plan transfers from the cash available in your current cycle.";
        Save.Content = state.RetrySave && state.Preview is not null ? "_Retry save" : IsFuture ? "_Save on this PC" : "_Save plan";
        Status.Text = state.Status;
        ShowPlan(state.Preview?.Plan ?? state.Saved, state.Preview is not null ? "Suggested plan" : "Saved plan");
    }

    private void ShowPlan(SavingsPlan? plan, string heading)
    {
        PlanPanel.Visibility = plan is null ? Visibility.Collapsed : Visibility.Visible;
        if (plan is null) return;
        PlanHeading.Text = heading;
        Period.Text = $"{plan.StartDate} through {plan.EndDate}";
        Summary.Text = plan.Summary;
        var rows = plan.Allocations ?? [];
        var total = rows.Sum(row => row.Amount);
        Budget.Text = string.Join(" · ", new[]
        {
            $"{LifeViewModel.SavingsMoney(total)} to transfer",
            IsFuture ? BudgetAmount("Take-home salary", plan.AvailableCash) : null,
            BudgetAmount("Cash left after transfers", plan.AvailableCash - total),
            BudgetAmount("Commitments", plan.Commitments),
            BudgetAmount("Living costs", plan.LivingCosts),
            BudgetAmount("Payday buffer", plan.Buffer),
        }.OfType<string>());
        Allocations.ItemsSource = rows.Select(row =>
        {
            var name = row.Name ?? plan.Accounts?.FirstOrDefault(account => account.Id == row.AccountId)?.Name ?? row.AccountId;
            var reason = row.Reason;
            if (row.AccountId == SavingsAccount.RetirementId && plan.RetirementImpact is { } impact)
                reason += $"\nProjected retirement balance {LifeViewModel.SavingsMoney(impact.BalanceWithTransfer)} " +
                    $"({LifeViewModel.SavingsMoney(impact.BalanceWithTransfer - impact.BalanceWithoutTransfer)} more).";
            return new AllocationRow(name, LifeViewModel.SavingsMoney(row.Amount), reason);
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
    private sealed record AllocationRow(string Name, string Amount, string Reason);
}
