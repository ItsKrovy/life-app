using System.Net.Http;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Life.Core;

namespace desktop_v2.Windows;

internal sealed class SecuritySession : IDisposable
{
    private readonly IssuerClient client;
    private static readonly Regex Token = new(@"\A[A-Za-z0-9_-]{43}\z", RegexOptions.CultureInvariant);
    private readonly Uri issuer;
    private readonly Uri hub;
    private readonly string credential;
    private readonly string keyName;
    private readonly SemaphoreSlim gate = new(1);
    private readonly SemaphoreSlim shadowGate = new(1);
    private string? access;
    private Guid deviceId;
    private string VaultTarget => credential + ".Vault.v1";
    private bool rememberBlocked;
    internal bool CanResumeVault => EncryptedOnly && !rememberBlocked && Credentials.Read(VaultTarget) is not null;

    internal void ForgetVault()
    {
        rememberBlocked = true;
        Vault.Lock();
        if (EncryptedOnly) Credentials.Delete(VaultTarget);
    }

    private Func<byte[]>? DeviceKey(byte[] binding, byte[]? candidate)
    {
        if (!EncryptedOnly || deviceId == Guid.Empty || (candidate is null && rememberBlocked)) return null;
        using var device = OpenDeviceKey();
        if (device is null || ReadRefresh() is not null) return null;
        var entropy = SHA256.HashData(Encoding.UTF8.GetBytes(
            $"{VaultTarget}\n{deviceId:D}\n{PublicKey(device)}\n{Convert.ToHexString(binding)}"));
        byte[] sealedKey;
        if (candidate is not null)
        {
            sealedKey = ProtectedData.Protect(candidate, entropy, DataProtectionScope.CurrentUser);
            Credentials.Write(VaultTarget, Convert.ToBase64String(sealedKey));
            rememberBlocked = false;
        }
        else
        {
            if (Credentials.Read(VaultTarget) is not { } value) return null;
            sealedKey = Convert.FromBase64String(value);
        }
        return () => ProtectedData.Unprotect(sealedKey, entropy, DataProtectionScope.CurrentUser);
    }
    private long checkedAt;
    private TimeSpan validity;

    private SecuritySession(Uri issuer, Uri hub)
    {
        if (EncryptedOnly && issuer == hub) throw new InvalidOperationException("Distinct HTTPS origins required.");
        this.issuer = issuer;
        client = new(issuer, management: false);
        this.hub = hub;
        credential = "Life.Wpf.SecurityV2." + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(issuer + "\n" + hub)));
        keyName = credential + ".Device";
    }

    internal static SecuritySession? FromBuild()
    {
        var issuer = BuildSetting("SecurityV2Issuer");
        var hub = BuildSetting("SecurityV2Hub");
        return string.IsNullOrEmpty(issuer) && string.IsNullOrEmpty(hub) ? null : new(Origin(issuer), Origin(hub));
    }

    internal static bool EncryptedOnly { get; } = string.Equals(BuildSetting("SecurityV2EncryptedOnly"), "true", StringComparison.OrdinalIgnoreCase);
    internal static bool SupportsVault => IsolatedPilot || EncryptedOnly;
    internal static bool IsolatedPilot { get; } = BuildSetting("SecurityV2Isolated") == "true";

    private static string? BuildSetting(string name) => typeof(SecuritySession).Assembly
        .GetCustomAttributes<AssemblyMetadataAttribute>().SingleOrDefault(item => item.Key == name)?.Value;

    private static Uri Origin(string? value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri) || uri.Scheme != "https" ||
            uri.AbsolutePath != "/" || uri.UserInfo.Length != 0 || uri.Query.Length != 0 || uri.Fragment.Length != 0)
            throw new InvalidOperationException("Security V2 requires an HTTPS origin.");
        return uri;
    }

    internal VaultAccess Vault { get; } = new();

    internal async Task<bool> UnlockVault(string password, string secret, string? recovery, CancellationToken cancellation, bool restore = false)
    {
        if (!SupportsVault) throw new InvalidOperationException();
        if (restore && !CanResumeVault) return false;
        var bearer = await Access(cancellation);
        if (recovery is not null && EncryptedOnly) ForgetVault();
        return await Vault.Unlock(token => Request("vault", null, bearer, token), password, secret, recovery,
            () => bearer == access ? validity - Stopwatch.GetElapsedTime(checkedAt) : TimeSpan.Zero, cancellation, EncryptedOnly ? DeviceKey : null, restore);
    }

    internal async Task<RealtimeConfig?> EncryptedState(CancellationToken token)
    {
        if (!EncryptedOnly) throw new InvalidOperationException();
        using var http = new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false })
            { MaxResponseContentBufferSize = 4096, Timeout = TimeSpan.FromSeconds(15) };
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(hub, "/api/security-v2/vault-state"));
        request.Headers.Authorization = new("Bearer", await Access(token));
        using var response = await http.SendAsync(request, token);
        response.EnsureSuccessStatusCode();
        using var document = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(token));
        var root = document.RootElement;
        if (!root.TryGetProperty("privateOnly", out var mode) || mode.ValueKind != JsonValueKind.True)
            throw new InvalidDataException();
        if (!root.TryGetProperty("realtime", out var metadata)) throw new InvalidDataException();
        var config = metadata.Deserialize<RealtimeConfig>(LifeJson.Options);
        if (config is not null && config.Channel != "presence-life-documents") throw new InvalidDataException();
        return config;
    }

    internal event Action? ShadowChanged;
    internal void RefreshShadow()
    {
        if (SupportsVault && Vault.Unlocked) ShadowChanged?.Invoke();
    }

    internal sealed record ShadowResult(int Revision, bool IsPrivate, bool HasPending, ShadowSpend.View? Spend,
        int Count, long? Latest, bool Importing, Snapshot? Dashboard);
    internal async Task<ShadowResult> VerifyShadow(CancellationToken token, bool refreshOnly, ShadowSpend.Edit? edit = null, bool dashboardOnly = false)
    {
        var ticket = Vault.Capture().Ticket;
        await shadowGate.WaitAsync(token);
        try
        {
            Vault.Check(ticket);
            return await ReadShadow(token, refreshOnly, edit, dashboardOnly);
        }
        finally { shadowGate.Release(); }
    }

    private async Task<ShadowResult> ReadShadow(CancellationToken token, bool refreshOnly, ShadowSpend.Edit? edit, bool dashboardOnly)
    {
        if (!SupportsVault || (IsolatedPilot && hub.AbsoluteUri != "https://localhost:8791/") || !Vault.Unlocked ||
            access is not { } bearer || AccessExpired) throw new InvalidOperationException();
        using var http = new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false })
        {
            BaseAddress = new Uri(hub, "/api/security-v2/"), MaxResponseContentBufferSize = 6 * 1024 * 1024,
            Timeout = TimeSpan.FromSeconds(15)
        };
        var directory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Life", IsolatedPilot ? "WindowsSecurityPilot" : "Windows", EncryptedOnly ? "encrypted-v1" : "shadow-v1");
        var sync = new ShadowSync(Vault, http, bearer, directory, EncryptedOnly);
        var revision = await sync.Run(token, refreshOnly, edit);
        // A separate inbox outage must not make a verified purchase look unsaved.
        var (count, latest) = edit is null && !dashboardOnly ? await sync.ReadReceipts(token) : (0, (long?)null);
        return new(revision, sync.IsPrivate, sync.HasPending, sync.Spend, count, latest, sync.Importing, sync.Dashboard);
    }

    internal Uri Portal => new(hub, "/api/security-v2/portal#add-windows");
    internal bool HasRefresh => CngKey.Exists(keyName) || ReadRefresh() is not null;
    internal bool AccessExpired => access is not null && Stopwatch.GetElapsedTime(checkedAt) >= validity;

    internal async Task<LifeConnection> SignIn(string password, string secretKey, string deviceCode, CancellationToken cancellation)
    {
        Vault.Lock();
        await gate.WaitAsync(cancellation);
        try
        {
            if (!Token.IsMatch(deviceCode)) throw new ArgumentException("Төхөөрөмж зөвшөөрөх кодоо шалгана уу.");
            var grant = await client.Login(password, secretKey, deviceCode, cancellation);
            ForgetVault();
            SaveRefresh(grant);
            var connection = await RestoreTrust(cancellation) ?? await AcceptAccess(grant, cancellation);
            if (EncryptedOnly)
            {
                var bearer = access!;
                await Vault.Unlock(token => Request("vault", null, bearer, token), password, secretKey, null,
                    () => bearer == access ? validity - Stopwatch.GetElapsedTime(checkedAt) : TimeSpan.Zero,
                    cancellation, DeviceKey);
            }
            return connection;
        }
        finally { gate.Release(); }
    }

    internal async Task<LifeConnection> Reconnect(CancellationToken cancellation)
    {
        await gate.WaitAsync(cancellation);
        try { return await Rotate(cancellation); }
        finally { gate.Release(); }
    }

    private async Task<string> Access(CancellationToken cancellation)
    {
        await gate.WaitAsync(cancellation);
        try
        {
            if (access is null || Stopwatch.GetElapsedTime(checkedAt) + TimeSpan.FromSeconds(10) >= validity)
                await Rotate(cancellation);
            return access!;
        }
        finally { gate.Release(); }
    }

    internal async Task SignOut(CancellationToken cancellation)
    {
        ForgetVault();
        await gate.WaitAsync(cancellation);
        try
        {
            using var key = OpenDeviceKey();
            var forgot = key is not null && await ProveDevice(key, "forget", allowOldIssuer: ReadRefresh() is not null, cancellation) is not null;
            if (!forgot)
            {
                var refresh = ReadRefresh();
                await Request("session/logout", refresh is null ? new { } : new { refresh }, access, cancellation);
            }
            Credentials.Delete(credential);
            key?.Delete();
            access = null;
        }
        finally { gate.Release(); }
    }

    private async Task<LifeConnection> Rotate(CancellationToken cancellation)
    {
        Vault.Lock();
        try
        {
            if (await RestoreTrust(cancellation) is { } trusted) return trusted;
            var refresh = ReadRefresh();
            if (refresh is null) throw RevokeLocalSession();
            var grant = await Request("session/refresh", new { refresh }, null, cancellation);
            SaveRefresh(grant);
            return await AcceptAccess(grant, cancellation);
        }
        catch (AuthorityRejected error) when (error.RejectsRenewal)
        {
            throw RevokeLocalSession();
        }
    }

    private LifeApiException RevokeLocalSession()
    {
        access = null;
        ForgetVault();
        Credentials.Delete(credential);
        using var key = OpenDeviceKey();
        key?.Delete();
        return new LifeApiException("Төхөөрөмжийн эрхийг баталгаажуулна уу.", unauthorized: true);
    }

    private string? ReadRefresh() => Credentials.Read(credential) is { } value && Token.IsMatch(value) ? value : null;

    private CngKey? OpenDeviceKey() => CngKey.Exists(keyName) ? CngKey.Open(keyName) : null;

    private async Task<LifeConnection?> RestoreTrust(CancellationToken cancellation)
    {
        using var existing = OpenDeviceKey();
        if (existing is not null)
        {
            try
            {
                if (await ProveDevice(existing, "resume", allowOldIssuer: false, cancellation) is { } active)
                {
                    Credentials.Delete(credential);
                    return await AcceptAccess(active, cancellation);
                }
            }
            catch (AuthorityRejected error) when (error.Code == "not_found" && ReadRefresh() is not null) { return null; }
        }
        var refresh = ReadRefresh();
        if (refresh is null) return null;
        using var key = existing is null ? CngKey.Create(CngAlgorithm.ECDsaP256, keyName,
            new CngKeyCreationParameters { ExportPolicy = CngExportPolicies.None, KeyUsage = CngKeyUsages.Signing }) : null;
        var deviceKey = existing ?? key!;
        try
        {
            await Request("device/trust", new { refresh, publicKey = PublicKey(deviceKey),
                signature = SignDevice(deviceKey, "trust", refresh) }, null, cancellation);
        }
        catch (AuthorityRejected error) when (error.Code == "not_found") { return null; }
        var enrolled = await ProveDevice(deviceKey, "resume", allowOldIssuer: false, cancellation)
            ?? throw new InvalidDataException("The enrolled device key was not accepted.");
        Credentials.Delete(credential);
        return await AcceptAccess(enrolled, cancellation);
    }

    private static string Encode(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string PublicKey(CngKey key)
    {
        using var signer = new ECDsaCng(key);
        return Encode(signer.ExportSubjectPublicKeyInfo());
    }

    private static string SignDevice(CngKey key, string action, string payload)
    {
        using var signer = new ECDsaCng(key);
        return Encode(signer.SignData(Encoding.ASCII.GetBytes($"device-key:windows:{action}:{payload}"),
            HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence));
    }

    private async Task<JsonElement?> ProveDevice(CngKey key, string action, bool allowOldIssuer, CancellationToken cancellation)
    {
        JsonElement pending;
        try { pending = await Request($"device/{action}/start", new { publicKey = PublicKey(key) }, null, cancellation); }
        catch (AuthorityRejected error) when (error.Code == "device_not_trusted" || (allowOldIssuer && error.Code == "not_found")) { return null; }
        var challenge = pending.GetProperty("challenge").GetString();
        if (challenge is null || !Token.IsMatch(challenge)) throw new InvalidDataException("Invalid device challenge.");
        var signature = SignDevice(key, action, challenge);
        try { return await Request($"device/{action}/finish", new { challenge, signature }, null, cancellation); }
        catch (AuthorityRejected error) when (error.Code == "device_not_trusted") { return null; }
    }

    private void SaveRefresh(JsonElement grant)
    {
        var refresh = grant.GetProperty("refresh").GetString() ?? "";
        if (!Token.IsMatch(refresh)) throw new InvalidDataException("Invalid session response.");
        Credentials.Write(credential, refresh);
    }

    private async Task<LifeConnection> AcceptAccess(JsonElement grant, CancellationToken cancellation)
    {
        var nextAccess = grant.GetProperty("access").GetString() ?? "";
        if (!Token.IsMatch(nextAccess)) throw new InvalidDataException("Invalid session response.");
        var requestedAt = Stopwatch.GetTimestamp();
        var self = await Request("me", null, nextAccess, cancellation);
        if (self.GetProperty("environment").GetString() != IssuerClient.Realm || self.GetProperty("platform").GetString() != "windows"
            || !self.GetProperty("device").TryGetGuid(out var device) || device == Guid.Empty)
            throw new InvalidDataException("Invalid device response.");
        var duration = self.GetProperty("expiresAt").GetDateTimeOffset() - self.GetProperty("serverTime").GetDateTimeOffset();
        if (duration <= TimeSpan.Zero || duration > TimeSpan.FromMinutes(15)) throw new InvalidDataException("Invalid session expiry.");
        deviceId = device;
        access = nextAccess;
        checkedAt = requestedAt;
        validity = duration;
        return new LifeConnection(hub, "", device) { SessionAccess = Access };
    }

    private Task<JsonElement> Request(string path, object? body, string? bearer, CancellationToken token) =>
        client.Request(path, body, bearer, token);

    internal IssuerClient OpenManagement() => new(issuer, management: true);

    public void Dispose()
    {
        Vault.Dispose();
        client.Dispose();
    }
}
