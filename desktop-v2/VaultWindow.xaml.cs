using System.Diagnostics;
using System.IO;
using System.Globalization;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows;
using System.Windows.Threading;
using desktop_v2.Windows;
using Life.Core;
using Microsoft.Win32;

namespace desktop_v2;

public partial class VaultWindow : Window
{
    private readonly SecuritySession session;
    private readonly DispatcherTimer timer = new() { Interval = TimeSpan.FromSeconds(1) };
    private readonly DispatcherTimer refresh = new() { Interval = TimeSpan.FromMilliseconds(350) };
    private bool refreshQueued;
    private int revision;
    internal Snapshot? Dashboard { get; private set; }
    private bool openingHome;
    private bool handedOff;
    private CancellationTokenSource? pending;

    internal VaultWindow(SecuritySession session)
    {
        this.session = session;
        InitializeComponent();
        if (SecuritySession.EncryptedOnly) RememberHint.Visibility = Visibility.Visible;
        if (SecuritySession.EncryptedOnly && session.Vault.Unlocked)
        {
            Inputs.Visibility = Visibility.Collapsed;
            ShadowButton.Visibility = LockButton.Visibility = Visibility.Visible;
            timer.Start();
            QueueRefresh();
        }
        else Lock();
        timer.Tick += (_, _) => { if (!session.Vault.Unlocked) Lock(); };
        session.ShadowChanged += QueueRefresh;
        refresh.Tick += async (_, _) =>
        {
            refresh.Stop();
            if (pending is not null) { refreshQueued = true; return; }
            if (session.Vault.Unlocked) await CheckShadow(true);
        };
        Deactivated += (_, _) => { if (!handedOff) Lock(); };
        SystemEvents.SessionSwitch += SessionChanged;
        SystemEvents.PowerModeChanged += PowerChanged;
        Closed += (_, _) =>
        {
            session.ShadowChanged -= QueueRefresh;
            SystemEvents.SessionSwitch -= SessionChanged;
            SystemEvents.PowerModeChanged -= PowerChanged;
            timer.Stop();
            refresh.Stop();
            if (!handedOff) Lock();
        };
    }

    private void PowerChanged(object sender, PowerModeChangedEventArgs e)
    {
        if (e.Mode is PowerModes.Suspend or PowerModes.Resume)
        {
            session.Vault.Lock();
            Dispatcher.InvokeAsync(Lock);
        }
    }

    private void SessionChanged(object sender, SessionSwitchEventArgs e)
    {
        session.Vault.Lock();
        Dispatcher.InvokeAsync(Lock);
    }

    private void ClearInputs()
    {
        Password.Clear();
        Secret.Clear();
        Recovery.Clear();
    }

    private void ChangeMode(object sender, RoutedEventArgs e)
    {
        ClearInputs();
        var recover = Recover.IsChecked == true;
        RecoveryFields.Visibility = recover ? Visibility.Visible : Visibility.Collapsed;
        Credentials.Visibility = recover ? Visibility.Collapsed : Visibility.Visible;
        (recover ? Recovery : Password).Focus();
    }

    private void Lock()
    {
        pending?.Cancel();
        session.Vault.Lock();
        timer.Stop();
        refresh.Stop();
        refreshQueued = false;
        ClearInputs();
        Status.Text = "Сан түгжээтэй байна.";
        Inputs.Visibility = Visibility.Visible;
        revision = 0;
        Dashboard = null;
        openingHome = false;
        ShowHome.Visibility = Visibility.Collapsed;
        Amount.Clear();
        Note.Clear();
        Purchase.Visibility = ShadowButton.Visibility = LockButton.Visibility = Visibility.Collapsed;
    }

    private void QueueRefresh()
    {
        refresh.Stop();
        refresh.Start();
    }

    private void ShowDashboard(object sender, RoutedEventArgs e)
    {
        if (pending is not null || !session.Vault.Unlocked || Dashboard is null) return;
        handedOff = true;
        DialogResult = true;
    }

    private async void VerifyShadow(object sender, RoutedEventArgs e) => await CheckShadow(false);

    private async void SaveExpense(object sender, RoutedEventArgs e)
    {
        if (pending is not null || !session.Vault.Unlocked || revision == 0) return;
        const NumberStyles style = NumberStyles.AllowDecimalPoint;
        if (!decimal.TryParse(Amount.Text.Trim().Replace(',', '.'), style, CultureInfo.InvariantCulture, out var value) ||
            value is <= 0 or > 90_071_992_547_409.91m || decimal.Round(value, 2) != value)
        {
            Status.Text = "Тэгээс их дүн оруулна уу. Бутархай хэсэг хоёр хүртэл оронтой байна.";
            return;
        }
        await CheckShadow(false, new(revision, value, Note.Text));
    }

    private async Task CheckShadow(bool refreshOnly, ShadowSpend.Edit? edit = null)
    {
        if (pending is not null) return;
        using var attempt = pending = new CancellationTokenSource();
        Purchase.IsEnabled = ShadowButton.IsEnabled = false;
        Status.Text = "Шифрлэсэн бүртгэлийг шалгаж байна…";
        try
        {
            var result = await session.VerifyShadow(attempt.Token, refreshOnly, edit, dashboardOnly: openingHome);
            if (!attempt.IsCancellationRequested && session.Vault.Unlocked)
            {
                revision = result.Revision;
                Dashboard = result.Dashboard;
                ShowHome.Visibility = Dashboard is not null ? Visibility.Visible : Visibility.Collapsed;
                Purchase.Visibility = result.Spend?.CanAdd == true && !result.HasPending && !result.Importing ? Visibility.Visible : Visibility.Collapsed;
                if (edit is not null || result.HasPending) { Amount.Clear(); Note.Clear(); }
                Status.Text = result.Importing
                    ? (revision == 0 ? "«Life Issuer нээх» товчоор орж, өмнөх баримтуудаа шифрлэж хуулна уу. Хоосон бүртгэл үүсгэхгүй."
                        : $"Шифрлэсэн хувилбар {revision}-ийг нээлээ. Өгөгдөл шилжүүлж дуустал зөвхөн унших боломжтой.")
                    : result.HasPending ? "Хүлээгдэж буй өөрчлөлт байна. Хуулбараа дахин шалгана уу."
                    : revision == 0 ? "Сан нээлттэй. Шифрлэсэн хуулбар хараахан үүсээгүй байна."
                    : edit is not null ? $"Зарлагыг шифрлэж хадгаллаа. Хувилбар {revision}."
                    : result.IsPrivate ? $"Шифрлэсэн хувилбар {revision}. Эхээс дахин хуулахгүй."
                    : $"Шифрлэсэн хуулбарыг тайлж шалгалаа. Хувилбар {revision}. Эх өгөгдөл өөрчлөгдөөгүй.";
                if (result.Spend is { } spend)
                {
                    Status.Text += $" Одоогийн мөчлөгт {spend.Count} зарлага байна.";
                    if (spend.Last is { } last)
                        Status.Text += $" Сүүлд бүртгэсэн зарлага ({last.Date:yyyy-MM-dd}) · {last.Amount:N2} ₮.";
                    if (spend.Report is { } week)
                    {
                        Status.Text += $" Хадгалсан тайлан ({week.Start:yyyy-MM-dd}-ээс эхэлсэн долоо хоног) · {week.SpendingMinor / 100m:N2} ₮.";
                        if (week.Inflow is { } incoming && week.Outflow is { } outgoing)
                            Status.Text += $" Банкны SMS-ээр бүртгэсэн орлого {incoming / 100m:N2} ₮, зарлага {outgoing / 100m:N2} ₮.";
                    }
                    if (spend.Manual is { } manual)
                        Status.Text += $" Сүүлд хадгалсан явцын тайлан ({manual.Start:yyyy-MM-dd}-ээс) · {manual.SpendingMinor / 100m:N2} ₮.";
                }
                if (result.Latest is { } minor)
                    Status.Text += $" Шифрлэсэн SMS ({result.Count}) дэх банкны сүүлийн үлдэгдэл {minor / 100m:N2} ₮.";
            }
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or IOException
            or InvalidDataException or JsonException or CryptographicException or ArgumentException or FormatException
            or KeyNotFoundException or InvalidOperationException or UnauthorizedAccessException or OverflowException)
        {
            if (!attempt.IsCancellationRequested && session.Vault.Unlocked)
            {
                Purchase.Visibility = Visibility.Collapsed;
                if (edit is not null) { Amount.Clear(); Note.Clear(); }
                Status.Text = edit is null ? "Хуулбарыг шалгаж чадсангүй. Холболт болон хувилбарын зөрүүг шалгана уу."
                    : "Хадгалалтыг баталгаажуулж чадсангүй. Зарлагыг дахин оруулахаас өмнө хуулбараа шалгана уу.";
            }
        }
        finally
        {
            pending = null;
            Purchase.IsEnabled = ShadowButton.IsEnabled = true;
            if (openingHome && Dashboard is not null && !attempt.IsCancellationRequested && session.Vault.Unlocked)
            {
                openingHome = false;
                ShowDashboard(this, new RoutedEventArgs());
            }
            else if (refreshQueued && session.Vault.Unlocked) QueueRefresh();
            refreshQueued = false;
        }
    }

    private void LockClick(object sender, RoutedEventArgs e)
    {
        Lock();
        try { session.ForgetVault(); }
        catch (System.ComponentModel.Win32Exception) { Status.Text = "Хадгалсан түлхүүрийг устгаж чадсангүй. Бүртгэлээс гарна уу."; }
    }

    private void Portal(object sender, RoutedEventArgs e)
    {
        Lock();
        var uri = new UriBuilder(session.Portal) { Fragment = "vault" }.Uri;
        Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
    }

    private async void Unlock(object sender, RoutedEventArgs e)
    {
        if (pending is not null) return;
        using var attempt = pending = new CancellationTokenSource();
        Inputs.IsEnabled = false;
        Status.Text = "Түлхүүрийг шалгаж байна…";
        try
        {
            var task = session.UnlockVault(Password.Password, Secret.Password,
                Recover.IsChecked == true ? Recovery.Password : null, attempt.Token);
            ClearInputs();
            var opened = await task;
            attempt.Token.ThrowIfCancellationRequested();
            if (!opened)
            {
                Status.Text = "Life Issuer порталын «Түлхүүрийн сан» хэсэгт эхлээд сангаа үүсгэнэ үү.";
                return;
            }
            openingHome = SecuritySession.EncryptedOnly;
            Status.Text = openingHome ? "Тоймыг ачаалж байна…" : "Сан нээлттэй. Өөр цонх руу шилжихэд эсвэл таван минутын дотор автоматаар түгжинэ.";
            Inputs.Visibility = Visibility.Collapsed;
            ShadowButton.Visibility = LockButton.Visibility = Visibility.Visible;
            timer.Start();
            QueueRefresh();
        }
        catch (OperationCanceledException) when (attempt.IsCancellationRequested) { }
        catch (Exception error) when (error is CryptographicException or FormatException or ArgumentException)
        {
            Status.Text = "Санг нээж чадсангүй. Нууц үг, түлхүүрээ шалгана уу.";
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or LifeApiException
            or IOException or InvalidOperationException or JsonException or KeyNotFoundException or InvalidDataException)
        {
            Status.Text = "Санд хандаж чадсангүй. Холболт болон төхөөрөмжийн эрхээ шалгана уу.";
        }
        finally
        {
            pending = null;
            Inputs.IsEnabled = true;
        }
    }
}
