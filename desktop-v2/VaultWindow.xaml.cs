using System.Diagnostics;
using System.IO;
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
    private CancellationTokenSource? pending;

    internal VaultWindow(SecuritySession session)
    {
        this.session = session;
        InitializeComponent();
        Lock();
        timer.Tick += (_, _) => { if (!session.Vault.Unlocked) Lock(); };
        session.ShadowChanged += QueueRefresh;
        refresh.Tick += async (_, _) =>
        {
            refresh.Stop();
            if (pending is not null) { refreshQueued = true; return; }
            if (session.Vault.Unlocked) await CheckShadow(true);
        };
        Deactivated += (_, _) => Lock();
        SystemEvents.SessionSwitch += SessionChanged;
        SystemEvents.PowerModeChanged += PowerChanged;
        Closed += (_, _) =>
        {
            session.ShadowChanged -= QueueRefresh;
            SystemEvents.SessionSwitch -= SessionChanged;
            SystemEvents.PowerModeChanged -= PowerChanged;
            Lock();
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
        ShadowButton.Visibility = LockButton.Visibility = Visibility.Collapsed;
    }

    private void QueueRefresh()
    {
        refresh.Stop();
        refresh.Start();
    }

    private async void VerifyShadow(object sender, RoutedEventArgs e) => await CheckShadow(false);

    private async Task CheckShadow(bool refreshOnly)
    {
        if (pending is not null) return;
        using var attempt = pending = new CancellationTokenSource();
        ShadowButton.IsEnabled = false;
        Status.Text = "Туршилтын өгөгдлийн хуулбарыг шалгаж байна…";
        try
        {
            var (revision, count, balance) = await session.VerifyShadow(attempt.Token, refreshOnly);
            if (!attempt.IsCancellationRequested && session.Vault.Unlocked)
            {
                Status.Text = revision == 0 ? "Сан нээлттэй. Шифрлэсэн хуулбар хараахан үүсээгүй байна."
                    : $"Шифрлэсэн хуулбарыг тайлж шалгалаа. Хувилбар {revision}. Эх өгөгдөл өөрчлөгдөөгүй.";
                if (balance is { } minor)
                    Status.Text += $" Шифрлэсэн SMS ({count}) дэх сүүлийн үлдэгдэл {minor / 100m:N2} ₮.";
            }
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or IOException
            or InvalidDataException or JsonException or CryptographicException or ArgumentException or FormatException
            or KeyNotFoundException or InvalidOperationException or UnauthorizedAccessException or OverflowException)
        {
            if (!attempt.IsCancellationRequested && session.Vault.Unlocked)
                Status.Text = "Хуулбарыг шалгаж чадсангүй. Холболт болон хувилбарын зөрүүг шалгана уу.";
        }
        finally
        {
            pending = null;
            ShadowButton.IsEnabled = true;
            if (refreshQueued && session.Vault.Unlocked) QueueRefresh();
            refreshQueued = false;
        }
    }

    private void LockClick(object sender, RoutedEventArgs e) => Lock();

    private void Portal(object sender, RoutedEventArgs e)
    {
        Lock();
        var uri = new UriBuilder(session.Portal) { Fragment = "" }.Uri;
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
            Status.Text = "Сан нээлттэй. Өөр цонх руу шилжихэд эсвэл таван минутын дотор автоматаар түгжинэ.";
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
