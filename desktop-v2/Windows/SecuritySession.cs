using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Life.Core;
using Life.SecurityLab;

namespace desktop_v2.Windows;

internal sealed class SecuritySession : IDisposable
{
    private const string Realm = "life-security-v2-production";
    private static readonly Regex Token = new(@"\A[A-Za-z0-9_-]{43}\z", RegexOptions.CultureInvariant);
    private readonly Uri issuer;
    private readonly Uri hub;
    private readonly string credential;
    private readonly string keyName;
    private readonly SemaphoreSlim gate = new(1);
    private readonly HttpClient http = new(new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false });
    private string? access;
    private long checkedAt;
    private TimeSpan validity;

    private SecuritySession(Uri issuer, Uri hub)
    {
        this.issuer = issuer;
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

    internal Uri Portal => new(hub, "/api/security-v2/portal");
    internal bool HasRefresh => CngKey.Exists(keyName) || ReadRefresh() is not null;
    internal bool AccessExpired => access is not null && Stopwatch.GetElapsedTime(checkedAt) >= validity;

    internal async Task<LifeConnection> SignIn(string password, string secretKey, string deviceCode, CancellationToken cancellation)
    {
        await gate.WaitAsync(cancellation);
        try
        {
            if (!Token.IsMatch(deviceCode)) throw new ArgumentException("Төхөөрөмж зөвшөөрөх кодоо шалгана уу.");
            var status = await Request("status", null, null, cancellation);
            if (status.GetProperty("environment").GetString() != Realm ||
                status.GetProperty("profile").GetString() != "life-pbkdf2-hkdf-v1" ||
                !status.GetProperty("registered").GetBoolean())
                throw new LifeApiException("Баталгаажуулах серверийн тохиргоог шалгана уу.");

            var keys = await Task.Run(() => Vault.Derive(password, secretKey, Vault.Decode(status.GetProperty("salt").GetString()!)), cancellation);
            CryptographicOperations.ZeroMemory(keys.Unlock);
            try
            {
                var (request, state) = await Task.Run(() => NativePake.Start(keys.Authentication), cancellation);
                var pending = await Request("login/start", new { request }, null, cancellation);
                var proof = await Task.Run(() => NativePake.Finish(keys.Authentication, state,
                    pending.GetProperty("response").GetString()!, production: true), cancellation);
                var grant = await Request("login/finish", new { challenge = pending.GetProperty("challenge").GetString(),
                    proof, deviceGrant = deviceCode }, null, cancellation);
                var next = await AcceptLegacy(grant, cancellation);
                return await RestoreTrust(cancellation) ?? next;
            }
            finally { CryptographicOperations.ZeroMemory(keys.Authentication); }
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
        try
        {
            if (await RestoreTrust(cancellation) is { } trusted) return trusted;
            var refresh = ReadRefresh() ?? throw new AuthorityRejected("authentication_failed");
            return await AcceptLegacy(await Request("session/refresh", new { refresh }, null, cancellation), cancellation);
        }
        catch (AuthorityRejected error) when (error.Code == "authentication_failed")
        {
            access = null;
            Credentials.Delete(credential);
            using var key = OpenDeviceKey();
            key?.Delete();
            throw new LifeApiException("Төхөөрөмжийн эрхийг баталгаажуулна уу.", unauthorized: true);
        }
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
                    return await AcceptTrusted(active, cancellation);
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
        return await AcceptTrusted(enrolled, cancellation);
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
        catch (AuthorityRejected error) when (error.Code == "authentication_failed")
        { throw new InvalidDataException("Device challenge could not be completed.", error); }
    }

    private async Task<LifeConnection> AcceptLegacy(JsonElement grant, CancellationToken cancellation)
    {
        var refresh = grant.GetProperty("refresh").GetString() ?? "";
        if (!Token.IsMatch(refresh)) throw new InvalidDataException("Invalid session response.");
        Credentials.Write(credential, refresh);
        return await AcceptAccess(grant, cancellation);
    }

    private async Task<LifeConnection> AcceptTrusted(JsonElement grant, CancellationToken cancellation)
    {
        try { return await AcceptAccess(grant, cancellation); }
        catch (AuthorityRejected error) when (error.Code == "authentication_failed")
        { throw new InvalidDataException("Device access could not be confirmed.", error); }
    }

    private async Task<LifeConnection> AcceptAccess(JsonElement grant, CancellationToken cancellation)
    {
        var nextAccess = grant.GetProperty("access").GetString() ?? "";
        if (!Token.IsMatch(nextAccess)) throw new InvalidDataException("Invalid session response.");
        var requestedAt = Stopwatch.GetTimestamp();
        var self = await Request("me", null, nextAccess, cancellation);
        if (self.GetProperty("environment").GetString() != Realm || self.GetProperty("platform").GetString() != "windows"
            || !self.GetProperty("device").TryGetGuid(out var device) || device == Guid.Empty)
            throw new InvalidDataException("Invalid device response.");
        var duration = self.GetProperty("expiresAt").GetDateTimeOffset() - self.GetProperty("serverTime").GetDateTimeOffset();
        if (duration <= TimeSpan.Zero || duration > TimeSpan.FromMinutes(15)) throw new InvalidDataException("Invalid session expiry.");
        access = nextAccess;
        checkedAt = requestedAt;
        validity = duration;
        return new LifeConnection(hub, "", device) { SessionAccess = Access };
    }

    private async Task<JsonElement> Request(string path, object? body, string? bearer, CancellationToken token)
    {
        using var request = new HttpRequestMessage(body is null ? HttpMethod.Get : HttpMethod.Post, new Uri(issuer, "/api/windows/" + path));
        if (body is not null) request.Content = JsonContent.Create(body);
        if (bearer is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(12));
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
        using var content = await response.Content.ReadAsStreamAsync(deadline.Token);
        var buffer = new byte[8193];
        try
        {
            var length = await content.ReadAtLeastAsync(buffer, buffer.Length, false, deadline.Token);
            if (length == buffer.Length) throw new InvalidDataException("Authority response is too large.");
            using var result = JsonDocument.Parse(buffer.AsMemory(0, length));
            if (result.RootElement.ValueKind != JsonValueKind.Object) throw new InvalidDataException("Invalid authority response.");
            if (!response.IsSuccessStatusCode)
            {
                var code = result.RootElement.TryGetProperty("error", out var value) && value.ValueKind == JsonValueKind.String
                    ? value.GetString() : null;
                if ((response.StatusCode, code) is (HttpStatusCode.NotFound, "device_not_trusted" or "not_found")
                    or (HttpStatusCode.Unauthorized, "authentication_failed")) throw new AuthorityRejected(code!);
                throw new LifeApiException(response.StatusCode == HttpStatusCode.TooManyRequests ? "Түр хүлээгээд дахин оролдоно уу."
                    : "Life бүртгэлийн баталгаажуулалт амжилтгүй.");
            }
            return result.RootElement.Clone();
        }
        finally { CryptographicOperations.ZeroMemory(buffer); }
    }

    public void Dispose() => http.Dispose();

    private sealed class AuthorityRejected(string code) : IOException("Authority rejected the device request.")
    {
        internal string Code { get; } = code;
    }
}
