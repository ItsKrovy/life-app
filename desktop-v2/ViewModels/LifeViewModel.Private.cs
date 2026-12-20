using desktop_v2.Windows;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed partial class LifeViewModel
{
    private Snapshot? privateDashboard;
    private bool refreshingPrivate, privateRefreshPending;
    private string privateError = "";
    private Snapshot? DisplaySnapshot => SecuritySession.EncryptedOnly ? privateDashboard : session?.Current;
    public bool PrivateWorkspace => SecuritySession.EncryptedOnly;
    public bool PrivateOpen => privateDashboard is not null;
    public string PrivateAction => PrivateOpen ? "Түгжих" : "Сангаа нээх";
    internal event Action? PrivateLocked;

    internal void ShowDashboard(Snapshot dashboard)
    {
        if (disposed || !PrivateWorkspace || !encryptedDevice.HasValue || security?.Vault.Unlocked != true) return;
        privateDashboard = dashboard;
        privateError = "";
        UpdateSnapshot();
    }

    internal void LockDashboard()
    {
        if (!PrivateWorkspace) return;
        security?.Vault.Lock();
        if (privateDashboard is null) return;
        privateDashboard = null;
        privateError = "";
        privateRefreshPending = false;
        PrivateLocked?.Invoke();
        UpdateSnapshot();
    }

    private async void RefreshDashboard()
    {
        if (!PrivateOpen || security is null || disposed) return;
        if (refreshingPrivate) { privateRefreshPending = true; return; }
        refreshingPrivate = true;
        OnChanged(nameof(SyncStatus));
        try
        {
            do
            {
                privateRefreshPending = false;
                var ticket = security.Vault.Capture().Ticket;
                var result = await security.VerifyShadow(lifetime.Token, refreshOnly: true, dashboardOnly: true);
                security.Vault.Check(ticket);
                if (result.Dashboard is null) throw new InvalidOperationException();
                ShowDashboard(result.Dashboard);
            } while (privateRefreshPending && PrivateOpen && !disposed);
        }
        catch (Exception)
        {
            if (security.Vault.Unlocked && PrivateOpen)
                privateError = "Шинэчилж чадсангүй. Сүүлд шалгасан мэдээллийг харуулж байна.";
            else LockDashboard();
        }
        finally
        {
            refreshingPrivate = false;
            OnChanged(nameof(SyncStatus));
            OnChanged(nameof(SyncError));
        }
    }
}
