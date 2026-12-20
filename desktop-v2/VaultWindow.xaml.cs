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
    private CancellationTokenSource? pending;

    internal VaultWindow(SecuritySession session)
    {
        this.session = session;
        InitializeComponent();
        Lock();
        timer.Tick += (_, _) => { if (!session.Vault.Unlocked) Lock(); };
        Deactivated += (_, _) => Lock();
        SystemEvents.SessionSwitch += SessionChanged;
        Closed += (_, _) =>
        {
            SystemEvents.SessionSwitch -= SessionChanged;
            Lock();
        };
    }

    private void SessionChanged(object sender, SessionSwitchEventArgs e) => Dispatcher.InvokeAsync(Lock);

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
        ClearInputs();
        Status.Text = "Сан түгжээтэй байна.";
        Inputs.Visibility = Visibility.Visible;
        LockButton.Visibility = Visibility.Collapsed;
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
            LockButton.Visibility = Visibility.Visible;
            timer.Start();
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
