using desktop_v2.Windows;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed partial class LifeViewModel
{
    private Snapshot? privateDashboard;
    private bool refreshingPrivate, privateRefreshPending;
    private bool privateActive, restoringDashboard;
    private int resumeVersion;

    internal void SetPrivateActive(bool active)
    {
        if (!PrivateWorkspace) return;
        privateActive = active;
        if (!active) LockDashboard();
        else if (PrivateOpen) RefreshDashboard();
        else if (!Connecting) _ = RestoreDashboard();
    }

    internal void ForgetDashboard()
    {
        LockDashboard();
        try { security?.ForgetVault(); }
        catch (Exception error) when (IsStorageError(error))
        {
            ConnectionMessage = "Windows-д хадгалсан түлхүүрийг устгаж чадсангүй. Бүртгэлээс гарна уу.";
        }
    }

    private async Task RestoreDashboard()
    {
        if (!privateActive || !PrivateWorkspace || security is null || !encryptedDevice.HasValue ||
            disposed || PrivateOpen || restoringDashboard) return;
        restoringDashboard = true;
        var version = resumeVersion;
        try
        {
            if (!security.Vault.Unlocked && !await security.UnlockVault("", "", null, lifetime.Token, restore: true)) return;
            if (!privateActive || version != resumeVersion || disposed) return;
            var ticket = security.Vault.Capture().Ticket;
            var result = await security.VerifyShadow(lifetime.Token, refreshOnly: true, dashboardOnly: true);
            security.Vault.Check(ticket);
            if (privateActive && version == resumeVersion && result.Dashboard is { } dashboard)
            {
                ShowDashboard(dashboard);
                ConnectionMessage = "Холбогдлоо.";
            }
        }
        catch (Exception)
        {
            if (!disposed && version == resumeVersion)
            {
                privateError = "Тоймыг сэргээж чадсангүй. Холболтоо шалгаад дахин шинэчилнэ үү.";
                OnChanged(nameof(SyncError));
            }
        }
        finally
        {
            restoringDashboard = false;
            if (version != resumeVersion && privateActive && !disposed && !Connecting) _ = RestoreDashboard();
        }
    }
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
        resumeVersion++;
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
