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
}

internal sealed record LegacyPreferences(
    string? Server, bool? ExpenseAlerts, bool? HeaterAlerts, bool? FastingAlerts,
    bool? ChangeAlerts, bool StartWithWindows);

internal sealed class LocalSettings
{
    private const string ConnectionTarget = "Life.Wpf.Connection";
    private const string StartupKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string StartupName = "Life WPF";
    private static readonly string DirectoryPath = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Life", "Windows");
    private static readonly string CachePath = Path.Combine(DirectoryPath, "background.json");
    private static readonly string LegacyDirectory = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "life.desktop");
    private static readonly string PreferencesPath = Path.Combine(DirectoryPath, "preferences.json");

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

    public void ClearCache() => File.Delete(CachePath);

    private static string FutureSalaryFile(Guid scope) => Path.Combine(DirectoryPath, $"future-salary-{scope:N}.json");

    public FutureSalaryPlan? ReadFutureSalaryPlan(Guid scope)
    {
        if (Read<string>(FutureSalaryFile(scope)) is not { } encoded) return null;
        var data = ProtectedData.Unprotect(Convert.FromBase64String(encoded), scope.ToByteArray(), DataProtectionScope.CurrentUser);
        try { return JsonSerializer.Deserialize<FutureSalaryPlan>(data, LifeJson.Options); }
        finally { CryptographicOperations.ZeroMemory(data); }
    }

    public void SaveFutureSalaryPlan(Guid scope, FutureSalaryPlan plan)
    {
        var data = JsonSerializer.SerializeToUtf8Bytes(plan, LifeJson.Options);
        try
        {
            var encrypted = ProtectedData.Protect(data, scope.ToByteArray(), DataProtectionScope.CurrentUser);
            Write(FutureSalaryFile(scope), Convert.ToBase64String(encrypted));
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

    public static bool HasLegacySettings => File.Exists(Path.Combine(LegacyDirectory, "preferences.json"));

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
