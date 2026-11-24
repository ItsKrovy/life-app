using System.ComponentModel;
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
    private SavingsPlan? savedPlan;
    private SavingsPlan? preview;
    private SavingsDraft? draft;
    private string? operationId;
    private bool saving;
    private bool closed;

    internal SavingsSuggestionsWindow(LifeViewModel viewModel)
    {
        this.viewModel = viewModel;
        savedPlan = viewModel.CurrentSavingsPlan;
        InitializeComponent();
        ShowPlan(savedPlan, "Saved plan");
        Status.Text = savedPlan is null ? "Get a savings suggestion for your current spending cycle." : "";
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

    private async void GenerateSuggestion(object sender, RoutedEventArgs e)
    {
        draft = null;
        operationId = null;
        Save.IsEnabled = Generate.IsEnabled = false;
        Save.Content = "_Save plan";
        ShowPlan(savedPlan, "Saved plan");
        Status.Text = "Preparing your suggestion…";
        try
        {
            var result = await viewModel.SuggestSavingsAsync(lifetime.Token);
            if (closed) return;
            preview = result.Recommendation.Deserialize<SavingsPlan>(LifeJson.Options);
            if (preview?.Allocations is not { Length: > 0 })
                throw new LifeApiException("The server did not return a complete savings recommendation.");
            draft = result;
            operationId = Guid.NewGuid().ToString("N");
            ShowPlan(preview, "Suggested plan");
            Save.IsEnabled = true;
            Status.Text = "";
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException or JsonException)
        {
            if (!closed)
                Status.Text = error is LifeApiException ? error.Message : "Could not get a savings suggestion. Try again.";
        }
        finally
        {
            if (!closed) Generate.IsEnabled = true;
        }
    }

    private async void SaveSuggestion(object sender, RoutedEventArgs e)
    {
        if (saving || draft is null || operationId is null) return;
        saving = true;
        Save.IsEnabled = Generate.IsEnabled = Cancel.IsEnabled = false;
        Status.Text = "Saving your plan…";
        try
        {
            await viewModel.SaveSavingsPlanAsync(operationId, draft, lifetime.Token);
            savedPlan = preview;
            draft = null;
            ShowPlan(savedPlan, "Saved plan");
            Status.Text = "Plan saved.";
        }
        catch (LifeApiException error) when (error.Rejected)
        {
            draft = null;
            ShowPlan(savedPlan, "Saved plan");
            Status.Text = error.Message;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            Status.Text = error is LifeApiException ? error.Message : "Could not confirm the plan save. Retry when connected.";
            Save.Content = "_Retry save";
        }
        finally
        {
            saving = false;
            Generate.IsEnabled = Cancel.IsEnabled = true;
            Save.IsEnabled = draft is not null;
        }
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

    private sealed record AllocationRow(string Name, string Amount, string Reason);
}
