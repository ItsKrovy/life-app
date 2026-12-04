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
    internal bool HasRefresh => Credentials.Read(credential) is { } value && Token.IsMatch(value);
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
                return await Accept(grant, cancellation);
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
            var refresh = Credentials.Read(credential);
            await Request("session/logout", refresh is null ? new { } : new { refresh }, access, cancellation);
            Credentials.Delete(credential);
            access = null;
        }
        finally { gate.Release(); }
    }

    private async Task<LifeConnection> Rotate(CancellationToken cancellation)
    {
        if (Credentials.Read(credential) is not { } refresh || !Token.IsMatch(refresh))
            throw new LifeApiException("Төхөөрөмжийн эрхийг баталгаажуулна уу.", unauthorized: true);
        try
        {
            return await Accept(await Request("session/refresh", new { refresh }, null, cancellation), cancellation);
        }
        catch (LifeApiException error) when (error.Unauthorized)
        {
            access = null;
            Credentials.Delete(credential);
            throw;
        }
    }

    private async Task<LifeConnection> Accept(JsonElement grant, CancellationToken cancellation)
    {
        var nextAccess = grant.GetProperty("access").GetString() ?? "";
        var refresh = grant.GetProperty("refresh").GetString() ?? "";
        if (!Token.IsMatch(nextAccess) || !Token.IsMatch(refresh)) throw new InvalidDataException("Invalid session response.");
        Credentials.Write(credential, refresh);
        var self = await Request("me", null, nextAccess, cancellation);
        if (self.GetProperty("environment").GetString() != Realm || self.GetProperty("platform").GetString() != "windows"
            || !self.GetProperty("device").TryGetGuid(out var device) || device == Guid.Empty)
            throw new InvalidDataException("Invalid device response.");
        var duration = self.GetProperty("expiresAt").GetDateTimeOffset() - self.GetProperty("serverTime").GetDateTimeOffset();
        if (duration <= TimeSpan.Zero || duration > TimeSpan.FromMinutes(15)) throw new InvalidDataException("Invalid session expiry.");
        access = nextAccess;
        checkedAt = Stopwatch.GetTimestamp();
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
        if (!response.IsSuccessStatusCode)
            throw new LifeApiException(response.StatusCode == HttpStatusCode.TooManyRequests ? "Түр хүлээгээд дахин оролдоно уу."
                : "Life бүртгэлийн баталгаажуулалт амжилтгүй.", unauthorized: response.StatusCode == HttpStatusCode.Unauthorized);
        using var content = await response.Content.ReadAsStreamAsync(deadline.Token);
        var buffer = new byte[8193];
        try
        {
            var length = await content.ReadAtLeastAsync(buffer, buffer.Length, false, deadline.Token);
            if (length == buffer.Length) throw new InvalidDataException("Authority response is too large.");
            using var result = JsonDocument.Parse(buffer.AsMemory(0, length));
            return result.RootElement.Clone();
        }
        finally { CryptographicOperations.ZeroMemory(buffer); }
    }

    public void Dispose() => http.Dispose();
}
