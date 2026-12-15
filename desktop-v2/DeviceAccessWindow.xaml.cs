using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using System.Windows;
using System.Windows.Threading;
using desktop_v2.ViewModels;
using desktop_v2.Windows;
using Life.Core;

namespace desktop_v2;

public partial class DeviceAccessWindow : Window
{
    private readonly IssuerClient client;
    private readonly Guid? local;
    private readonly CancellationTokenSource lifetime = new();
    private readonly DispatcherTimer timeout = new() { Interval = TimeSpan.FromMinutes(5) };
    private bool signedIn;
    private Task pending = Task.CompletedTask;

    internal DeviceAccessWindow(IssuerClient client, Guid? local)
    {
        this.client = client;
        this.local = local;
        InitializeComponent();
        timeout.Tick += (_, _) => Close();
        Closed += EndSession;
    }

    private async void EndSession(object? sender, EventArgs args)
    {
        timeout.Stop();
        lifetime.Cancel();
        Password.Clear();
        Secret.Clear();
        await pending;
        try
        {
            if (signedIn) await client.Request("session/logout", new { }, null, CancellationToken.None);
        }
        catch (Exception error) when (Expected(error)) { /* Discard the private cookies even when offline. */ }
        finally { client.Dispose(); lifetime.Dispose(); }
    }

    private void Verify(object sender, RoutedEventArgs args) => pending = Run(async () =>
    {
        var password = Password.Password;
        var key = Secret.Password.Trim();
        Password.Clear();
        Secret.Clear();
        await client.Login(password, key, null, lifetime.Token);
        signedIn = true;
        if (lifetime.IsCancellationRequested) return;
        timeout.Start();
        SignIn.Visibility = Visibility.Collapsed;
        Roster.Visibility = Visibility.Visible;
        await LoadDevices();
    });

    private void Refresh(object sender, RoutedEventArgs args) => pending = Run(LoadDevices);

    private void Revoke(object sender, RoutedEventArgs args)
    {
        if (sender is not FrameworkElement { DataContext: IssuerDevice { ThisPc: false } row }) return;
        if (MessageBox.Show(this, row.Confirmation, row.Action, MessageBoxButton.YesNo,
            MessageBoxImage.Warning, MessageBoxResult.No) != MessageBoxResult.Yes || !IsVisible) return;
        pending = Run(async () =>
        {
            await client.Request("device/revoke", new { device = row.Id }, null, lifetime.Token);
            await LoadDevices();
            Status.Text = $"{row.Title} төхөөрөмжийн бүртгэлийг хаслаа.";
        });
    }

    private async Task LoadDevices()
    {
        var rows = IssuerDevice.Read(await client.Request("devices", null, null, lifetime.Token), local);
        Devices.ItemsSource = rows;
        Summary.Text = rows.Length == 0 ? "Өөр төхөөрөмж бүртгэлгүй байна."
            : rows.Any(row => row.State == "") ? $"Нийт {rows.Length} төхөөрөмж · Төлөв харахын тулд issuer-ийг шинэчилнэ үү."
            : $"Нийт {rows.Length} төхөөрөмж   ·   {rows.Count(row => row.State == "active")} идэвхтэй";
        Status.Text = local.HasValue ? "Энэ компьютерээс гарах бол Тохиргоо хэсгийн Гарах товчийг ашиглана уу." : "";
    }

    private static bool Expected(Exception error) => error is IOException or InvalidDataException or HttpRequestException
        or OperationCanceledException or LifeApiException or CryptographicException or FormatException or ArgumentException
        or JsonException or InvalidOperationException or KeyNotFoundException or DllNotFoundException or EntryPointNotFoundException;

    private async Task Run(Func<Task> action)
    {
        ContentArea.IsEnabled = false;
        Status.Text = signedIn ? "Шинэчилж байна…" : "Баталгаажуулж байна…";
        try { await action(); }
        catch (Exception error) when (Expected(error))
        {
            if (signedIn)
            {
                Devices.ItemsSource = null;
                Summary.Text = "Төхөөрөмжийн мэдээллийг шинэчилж чадсангүй.";
            }
            Status.Text = !signedIn ? "Холболт, нууц үг болон Secret Key-гээ шалгана уу."
                : error is AuthorityRejected ? "Энэ цонхыг хааж, дахин баталгаажуулна уу."
                : "Холболтоо шалгаад жагсаалтыг дахин шинэчилнэ үү.";
        }
        finally { ContentArea.IsEnabled = true; }
    }
}
