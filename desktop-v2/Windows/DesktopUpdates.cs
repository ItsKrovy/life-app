using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using desktop_v2.ViewModels;
using Velopack;

namespace desktop_v2.Windows;

internal sealed class DesktopUpdates : INotifyPropertyChanged, IDisposable
{
    private static readonly HttpClient Http = new(new HttpClientHandler { AllowAutoRedirect = false })
    {
        Timeout = TimeSpan.FromSeconds(30),
    };
    private static readonly HttpClient LoopbackHttp = new(new HttpClientHandler { AllowAutoRedirect = false, UseProxy = false })
    {
        Timeout = TimeSpan.FromSeconds(30),
    };

    private readonly CancellationTokenSource lifetime = new();
    private readonly VerifiedUpdateManager manager;
    private readonly string publicKey;
    private static readonly bool IsolatedPilot = typeof(DesktopUpdates).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
        .Any(item => item.Key == "SecurityV2Isolated" && item.Value == "true");
    private static readonly bool UpdateTest = IsolatedPilot && typeof(DesktopUpdates).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
        .Any(item => item.Key == "SecurityV2UpdateTest" && item.Value == "true");
    private bool checking;
    private bool checkQueued;
    private bool installing;
    private bool disposed;
    private bool automaticRestartPending;
    private VelopackAsset? ready;
    private string message;

    public DesktopUpdates(Action restart)
        : this(restart, UpdateTest ? LoopbackHttp : Http,
            UpdateTest ? new Uri("http://127.0.0.1:8792/") : new Uri("https://download.glpzghoo.space/"),
            typeof(DesktopUpdates).Assembly.GetCustomAttributes<AssemblyMetadataAttribute>()
                .SingleOrDefault(item => item.Key == "DesktopReleasePublicKey")?.Value ?? "")
    {
    }

    internal DesktopUpdates(Action restart, HttpClient http, Uri origin, string publicKey)
    {
        this.publicKey = publicKey;
        manager = new(new SignedReleaseSource(http, origin, publicKey, lifetime.Token, UpdateTest),
            UpdateTest ? "security-pilot" : null);
        message = Available ? $"Суулгасан хувилбар {manager.CurrentVersion}." : "Шинэчлэлт авахын тулд албан ёсны суулгагч ашиглана уу.";
        CheckCommand = new(() => Check(manual: true), () => Available && !checking && !installing);
        RestartCommand = new(restart, () => ready is not null && !checking && !installing);
    }

    public event PropertyChangedEventHandler? PropertyChanged;
    public event Action<string>? UpdateReady;
    public ActionCommand CheckCommand { get; }
    public ActionCommand RestartCommand { get; }
    public string InstalledVersion => manager.CurrentVersion?.ToString() ?? typeof(DesktopUpdates).Assembly.GetName().Version!.ToString(3);
    public bool HasUpdate => ready is not null;
    public bool CanApplyAutomatically => automaticRestartPending && HasUpdate && !checking && !installing && !disposed;
    private bool Available => (!IsolatedPilot || UpdateTest) && publicKey.Length != 0 && manager.IsInstalled;
    public string Message
    {
        get => message;
        private set
        {
            message = value;
            PropertyChanged?.Invoke(this, new(nameof(Message)));
        }
    }

    public void Check(string? announcedVersion = null, bool manual = false)
    {
        if (disposed || !Available)
            return;
        if (announcedVersion is not null &&
            (!Version.TryParse(announcedVersion, out var version) ||
                version <= Version.Parse((ready?.Version ?? manager.CurrentVersion)!.ToString())))
            return;
        if (checking || installing)
        {
            checkQueued = true;
            return;
        }
        _ = CheckAsync(manual);
    }

    private async Task CheckAsync(bool manual)
    {
        checking = true;
        CheckCommand.Update();
        RestartCommand.Update();
        var token = lifetime.Token;
        var progress = new Progress<int>(percent =>
        {
            if (checking && !disposed)
                Message = $"Шинэчлэлт татаж байна… {percent}%";
        });

        try
        {
            do
            {
                checkQueued = false;
                if (manual)
                    Message = "Шинэчлэлт шалгаж байна…";
                var update = await manager.CheckForUpdatesAsync();
                if (disposed || installing)
                    return;
                if (update is null)
                {
                    ready = null;
                    automaticRestartPending = false;
                    Message = $"Та хамгийн сүүлийн {manager.CurrentVersion} хувилбарыг ашиглаж байна.";
                    continue;
                }
                var asset = update.TargetFullRelease;
                var alreadyReady = ready?.Version == asset.Version;
                ready = null;
                automaticRestartPending = false;
                RestartCommand.Update();
                Message = $"{asset.Version} хувилбарыг татаж байна…";
                await manager.PrepareAsync(update, percent => ((IProgress<int>)progress).Report(percent), token);
                if (disposed)
                    return;
                ready = asset;
                automaticRestartPending = true;
                Message = ReadyMessage(asset);
                if (!alreadyReady)
                    UpdateReady?.Invoke(asset.Version.ToString());
            } while (checkQueued && !disposed && !installing);
        }
        catch (OperationCanceledException) when (disposed) { }
        catch (Exception error)
        {
            Trace.TraceWarning("Компьютерын аппын шинэчлэлийг шалгаж чадсангүй: {0}", error.Message);
            Message = ready is { } prior && automaticRestartPending ? ReadyMessage(prior)
                : "Шинэчлэлтийг бэлтгэж чадсангүй. Холболтоо шалгаад дахин оролдоно уу.";
        }
        finally
        {
            checking = false;
            RestartCommand.Update();
            CheckCommand.Update();
            if (checkQueued && !disposed && !installing)
                Check();
        }
    }

    private static string ReadyMessage(VelopackAsset asset) =>
        $"{asset.Version} хувилбар бэлэн. Life боломжтой үед автоматаар дахин эхэлнэ.";

    public async Task<bool> ApplyAsync(bool restartAfter, Func<bool> canExit, Func<string[]?>? restartArgs = null)
    {
        if (ready is not { } asset || checking || installing)
            return false;
        automaticRestartPending = false;
        installing = true;
        CheckCommand.Update();
        RestartCommand.Update();
        try
        {
            // Re-read the signed feed before applying so a superseded release is
            // discarded even if it was already downloaded.
            var current = await manager.CheckForUpdatesAsync();
            if (current?.TargetFullRelease is not { } latest || latest.Version != asset.Version ||
                latest.SHA256 != asset.SHA256)
            {
                ready = null;
                checkQueued |= current is not null;
                Message = $"Бэлдсэн шинэчлэлт хуучирсан байна. Суулгасан хувилбар {manager.CurrentVersion}.";
                return false;
            }
            using var verified = await manager.OpenVerifiedAsync(asset, lifetime.Token);
            if (disposed)
                return false;
            if (!canExit())
            {
                automaticRestartPending = true;
                return false;
            }
            manager.WaitExitThenApplyUpdates(asset, silent: true, restart: restartAfter,
                restartArgs: restartAfter ? restartArgs?.Invoke() : null);
            checkQueued = false;
            return true;
        }
        catch (Exception error)
        {
            Trace.TraceWarning("Компьютерын аппын шинэчлэлийг суулгаж эхэлж чадсангүй: {0}", error.Message);
            Message = "Шинэчлэлтийг эхлүүлж чадсангүй. Шинэчлэлт шалгаад дахин оролдоно уу.";
            return false;
        }
        finally
        {
            installing = false;
            CheckCommand.Update();
            RestartCommand.Update();
            if (checkQueued && !disposed)
                Check();
        }
    }

    public void Dispose()
    {
        disposed = true;
        lifetime.Cancel();
        lifetime.Dispose();
    }

    private sealed class VerifiedUpdateManager(SignedReleaseSource source, string? channel)
        : UpdateManager(source, new UpdateOptions { ExplicitChannel = channel })
    {
        public async Task PrepareAsync(UpdateInfo update, Action<int> progress, CancellationToken token)
        {
            var asset = update.TargetFullRelease;
            var path = PackagePath(asset);
            if (File.Exists(path))
            {
                try { using var cached = await OpenVerifiedAsync(asset, token); return; }
                catch (InvalidDataException) { File.Delete(path); }
            }
            await DownloadUpdatesAsync(update, progress, token);
        }

        public async Task<FileStream> OpenVerifiedAsync(VelopackAsset asset, CancellationToken token)
        {
            var file = File.OpenRead(PackagePath(asset));
            try
            {
                if (file.Length != asset.Size ||
                    Convert.ToHexString(await SHA256.HashDataAsync(file, token)) != asset.SHA256)
                    throw new InvalidDataException("Татсан шинэчлэлийн SHA-256 шалгалт амжилтгүй боллоо.");
                return file;
            }
            catch
            {
                file.Dispose();
                throw;
            }
        }

        private string PackagePath(VelopackAsset asset) =>
            Path.Combine(Locator.PackagesDir ?? throw new InvalidOperationException("Update package directory is missing."),
                asset.FileName);
    }
}
