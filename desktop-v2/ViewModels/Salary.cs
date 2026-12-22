using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record SalaryRow(SalaryEntry Entry, bool Editable)
{
    public bool CanChange => Editable && Entry.ReceivedMnt is null;
    public string Status => Entry.ReceivedMnt is null ? "Хүлээгдэж байна" : "Бүртгэсэн · Түгжсэн";
    public string Gross => $"{Entry.GrossUsd:N2} USD";
    public string Estimate => FormatEstimate(Entry.EstimatedUsd, Entry.EstimatedMnt);
    public string Received => LifeViewModel.SavingsMoney(Entry.ReceivedMnt);
    public string Difference => Entry.ReceivedMnt is { } received && Entry.EstimatedMnt is { } estimate
        ? $"Зөрүү {(received > estimate ? "+" : "")}{LifeViewModel.SavingsMoney(received - estimate)}" : "";

    public static string FormatEstimate(decimal usd, decimal? mnt) =>
        $"{usd:N2} USD" + (mnt is null ? "" : $" · {LifeViewModel.SavingsMoney(mnt)}");
}

internal sealed partial class LifeViewModel
{
    internal SalaryLog? SalaryData => session?.Current?.SalaryLogs;
    public bool CanEditSalary => HasWorkspaceSnapshot && SalaryData?.CanEdit == true;
    public string SalaryNotice => !HasWorkspaceSnapshot ? EmptyMessage : SalaryData switch
    {
        null => "Цалингийн бүртгэлийг ачаалж чадсангүй. Шинэчлэх товчийг дарна уу.",
        { CanEdit: false } => "Серверийн энэ хувилбар дээр цалинг зөвхөн харах боломжтой.",
        _ => "",
    };
    public string SalaryEmpty => CanEditSalary ? "Цалингийн бүртгэл алга." : "";
    public SalaryRow[] Salary => (SalaryData?.Entries ?? []).Where(row => row is not null)
        .OrderByDescending(row => row.Month).Select(row => new SalaryRow(row, CanEditSalary)).ToArray();
    public SpendingCard[] SalaryMetrics => SalaryData is { Entries.Length: > 0, Totals: { } totals }
        ? [
            new("Нийт хүлээн авсан", SavingsMoney(totals.ReceivedMnt)),
            new("Сарын дундаж", SavingsMoney(totals.AverageMnt)),
            new("Цэвэр цалингийн тооцоо", SalaryRow.FormatEstimate(totals.EstimatedUsd, totals.EstimatedMnt)),
            new("Цалин авсан сар", $"{totals.Months} · Хүлээгдэж буй цалин {totals.Pending}"),
        ] : [];

    public async Task<SalaryEstimate> PreviewSalaryAsync(SalaryDraft draft, CancellationToken token)
    {
        if (connection is not { } saved || session is not { } active || !CanEditSalary)
            throw new LifeApiException("Цалингийн бүртгэлийг шинэчилнэ үү.");
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(active.Cancellation, token);
        return await api.PreviewSalaryAsync(saved, draft, cancellation.Token);
    }

    public async Task SaveSalaryAsync(SalaryChange change)
    {
        if (connection is not { } saved || session is not { } active || !CanEditSalary)
            throw new LifeApiException("Цалингийн бүртгэлийг шинэчилнэ үү.");
        try { await api.SaveSalaryAsync(saved, change, active.Cancellation); }
        finally { active.Refresh(); }
    }
}
