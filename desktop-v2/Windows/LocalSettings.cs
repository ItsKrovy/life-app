using System.IO;
using System.Security.Cryptography;
using System.Text.Json;
using Life.Core;
using Microsoft.Win32;

namespace desktop_v2.Windows;

internal sealed record Preferences
{
    public bool ExpenseAlerts { get; init; } = true;
    public bool HeaterAlerts { get; init; } = true;
    public bool FastingAlerts { get; init; } = true;
    public bool DocumentAlerts { get; init; } = true;
    public string? Shortcut { get; init; }
    public string? Appearance { get; init; }
}

internal sealed record LegacyPreferences(
    string? Server, bool? ExpenseAlerts, bool? HeaterAlerts, bool? FastingAlerts,
    bool? ChangeAlerts, bool StartWithWindows);

internal sealed class LocalSettings
{
    private const string ConnectionTarget = "Life.Wpf.Connection";
    private const string StartupKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string StartupPreferences = @"Software\Life\Windows\Startup";
    private static readonly string StartupName = SecuritySession.IsolatedPilot ? "Life WPF Security Pilot" : "Life WPF";
    private static readonly string DirectoryPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Life",
        SecuritySession.IsolatedPilot ? "WindowsSecurityPilot" : "Windows");
    private static readonly string CachePath = Path.Combine(DirectoryPath, "background.json");
    private static readonly string WorkspaceCachePath = Path.Combine(DirectoryPath, "workspace-cache.json");
    private static readonly string LegacyDirectory = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "life.desktop");
    private static readonly string PreferencesPath = Path.Combine(DirectoryPath, "preferences.json");
    private static readonly string BoundsPath = Path.Combine(DirectoryPath, "window.json");

    public LifeConnection? ReadConnection()
    {
        if (Credentials.Read(ConnectionTarget) is not { } raw)
            return null;
        var record = JsonSerializer.Deserialize<LifeConnection>(raw, LifeJson.Options);
        if (record is null || record.Scope == Guid.Empty)
            throw new InvalidDataException("Windows-оос буруу холболтын мэдээлэл ирлээ.");
        return LifeConnection.Create(record.Server.AbsoluteUri, record.Secret) with { Scope = record.Scope };
    }

    public void SaveConnection(LifeConnection connection) =>
        Credentials.Write(ConnectionTarget, JsonSerializer.Serialize(connection, LifeJson.Options));

    public void ClearConnection() => Credentials.Delete(ConnectionTarget);

    public BackgroundCache? ReadCache() => Read<BackgroundCache>(CachePath);

    public void WriteCache(BackgroundCache cache) => Write(CachePath, cache);

    public void ClearCache()
    {
        try { File.Delete(CachePath); }
        finally { File.Delete(WorkspaceCachePath); }
    }

    public CachedWorkspace? ReadWorkspaceCache(Guid scope) => ReadProtected<CachedWorkspace>(WorkspaceCachePath, scope);

    public void WriteWorkspaceCache(CachedWorkspace cache)
    {
        if (cache.Snapshot.Spend is not { } spend) return;
        var projection = cache.Snapshot with
        {
            Spend = spend with
            {
                Expenses = spend.Expenses?.Where(row => row is not null).Take(20)
                    .Select(row => row with { CategoryEditable = false }).ToArray(),
                Transactions = spend.Transactions?.Where(row => row is not null).Take(100)
                    .Select(row => row with { CategoryEditable = false, BillLinkable = false }).ToArray(),
            },
            Heater = null, Realtime = null, Fasting = null, Savings = null, Bills = null, ActionLog = null,
            SalaryLogs = null, SteamWishlist = null, Capabilities = null, GoldHeads = null,
        };
        WriteProtected(WorkspaceCachePath, cache.Scope, cache with { Snapshot = projection }, maxBytes: 512 * 1024);
    }

    private static string FutureSalaryFile(Guid scope) => Path.Combine(DirectoryPath, $"future-salary-{scope:N}.json");
    private static string ExpenseFile(Guid scope) => Path.Combine(DirectoryPath, $"expense-pending-{scope:N}.json");

    public FutureSalaryPlan? ReadFutureSalaryPlan(Guid scope) => ReadProtected<FutureSalaryPlan>(FutureSalaryFile(scope), scope);
    public void SaveFutureSalaryPlan(Guid scope, FutureSalaryPlan plan) => WriteProtected(FutureSalaryFile(scope), scope, plan);
    public ExpenseCreate? ReadPendingExpense(Guid scope) => ReadProtected<ExpenseCreate>(ExpenseFile(scope), scope);
    public void SavePendingExpense(Guid scope, ExpenseCreate command) => WriteProtected(ExpenseFile(scope), scope, command);
    public void ClearPendingExpense(Guid scope) => File.Delete(ExpenseFile(scope));
    public WindowBounds? ReadWindowBounds() => Read<WindowBounds>(BoundsPath);
    public void SaveWindowBounds(WindowBounds bounds) => Write(BoundsPath, bounds);

    private static T? ReadProtected<T>(string path, Guid scope)
    {
        if (Read<string>(path) is not { } encoded) return default;
        var data = ProtectedData.Unprotect(Convert.FromBase64String(encoded), scope.ToByteArray(), DataProtectionScope.CurrentUser);
        try { return JsonSerializer.Deserialize<T>(data, LifeJson.Options); }
        finally { CryptographicOperations.ZeroMemory(data); }
    }

    private static void WriteProtected<T>(string path, Guid scope, T value, int? maxBytes = null)
    {
        var data = JsonSerializer.SerializeToUtf8Bytes(value, LifeJson.Options);
        try
        {
            if (data.Length > maxBytes) throw new IOException("Cached workspace is too large.");
            var encrypted = ProtectedData.Protect(data, scope.ToByteArray(), DataProtectionScope.CurrentUser);
            Write(path, Convert.ToBase64String(encrypted));
        }
        finally { CryptographicOperations.ZeroMemory(data); }
    }

    private static string PcCredential(Guid scope) => $"Life.Wpf.Pc.{scope:N}";
    private static string PcFile(Guid scope) => Path.Combine(DirectoryPath, $"pc-{scope:N}.json");

    public (PcRegistration State, string Token)? ReadPc(Guid scope)
    {
        var state = Read<PcRegistration>(PcFile(scope));
        var token = Credentials.Read(PcCredential(scope));
        return state?.Scope == scope && token is { Length: 64 } ? (state, token) : null;
    }

    public (PcRegistration State, string Token) CreatePc(Guid scope, string name)
    {
        var token = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
        var state = new PcRegistration(scope, Guid.NewGuid().ToString(), name, false, false, [], []);
        Credentials.Write(PcCredential(scope), token);
        WritePc(state);
        return (state, token);
    }

    public void WritePc(PcRegistration state) => Write(PcFile(state.Scope), state);

    public static bool HasLegacySettings => !SecuritySession.IsolatedPilot && File.Exists(Path.Combine(LegacyDirectory, "preferences.json"));

    public static (LegacyPreferences Preferences, string? Shortcut) ReadLegacySettings()
    {
        var preferences = Read<LegacyPreferences>(Path.Combine(LegacyDirectory, "preferences.json"))
            ?? throw new FileNotFoundException("Life-ийн өмнөх хувилбарын тохиргоо олдсонгүй.");
        return (preferences, Read<string>(Path.Combine(LegacyDirectory, "shortcut.json")));
    }

    public Preferences ReadPreferences() => Read<Preferences>(PreferencesPath) ?? new();

    public void SavePreferences(Preferences preferences) => Write(PreferencesPath, preferences);

    public static bool StartsWithWindows() =>
        Registry.CurrentUser.OpenSubKey(StartupKey) is { } key && ReadStartup(key);

    public static bool InitializeStartup()
    {
        using var configured = Registry.CurrentUser.OpenSubKey(StartupPreferences);
        if (configured?.GetValue(StartupName) is null && File.Exists(Path.Combine(AppContext.BaseDirectory, "..", "Update.exe")))
            SetStartup(true);
        return StartsWithWindows();
    }

    private static bool ReadStartup(RegistryKey key)
    {
        using (key)
            return key.GetValue(StartupName) is string command && command.Length > 0;
    }

    public static void SetStartup(bool enable)
    {
        using var key = Registry.CurrentUser.CreateSubKey(StartupKey);
        if (enable)
            key.SetValue(StartupName, $"\"{Environment.ProcessPath}\" --background");
        else
            key.DeleteValue(StartupName, throwOnMissingValue: false);
        using var configured = Registry.CurrentUser.CreateSubKey(StartupPreferences);
        configured.SetValue(StartupName, enable ? 1 : 0);
    }

    public static void RemoveStartup()
    {
        using var startup = Registry.CurrentUser.OpenSubKey(StartupKey, writable: true);
        startup?.DeleteValue(StartupName, throwOnMissingValue: false);
        using var configured = Registry.CurrentUser.OpenSubKey(StartupPreferences, writable: true);
        configured?.DeleteValue(StartupName, throwOnMissingValue: false);
    }

    private static T? Read<T>(string filename)
    {
        try { return JsonSerializer.Deserialize<T>(File.ReadAllText(filename), LifeJson.Options); }
        catch (FileNotFoundException) { return default; }
        catch (DirectoryNotFoundException) { return default; }
    }

    private static void Write<T>(string filename, T value)
    {
        Directory.CreateDirectory(DirectoryPath);
        var temp = filename + ".tmp";
        try
        {
            File.WriteAllText(temp, JsonSerializer.Serialize(value, LifeJson.Options));
            File.Move(temp, filename, overwrite: true);
        }
        finally { File.Delete(temp); }
    }
}
