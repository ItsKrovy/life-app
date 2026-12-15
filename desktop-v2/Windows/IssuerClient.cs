using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text.Json;
using Life.Core;
using Life.SecurityLab;

namespace desktop_v2.Windows;

// A management window has its own memory-only portal cookie jar. It never
// borrows the Windows access grant or the user's browser cookies.
internal sealed class IssuerClient(Uri issuer, bool management) : IDisposable
{
    internal const string Realm = "life-security-v2-production";
    private readonly HttpClient http = new(new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = management });

    internal async Task<JsonElement> Login(string password, string secretKey, string? deviceCode, CancellationToken cancellation)
    {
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
            var challenge = pending.GetProperty("challenge").GetString();
            return await Request("login/finish", management ? new { challenge, proof }
                : new { challenge, proof, deviceGrant = deviceCode }, null, cancellation);
        }
        finally { CryptographicOperations.ZeroMemory(keys.Authentication); }
    }

    internal async Task<JsonElement> Request(string path, object? body, string? bearer, CancellationToken token)
    {
        using var request = new HttpRequestMessage(body is null ? HttpMethod.Get : HttpMethod.Post, new Uri(issuer, (management ? "/api/web/" : "/api/windows/") + path));
        if (management && body is not null) request.Headers.Add("Origin", issuer.GetLeftPart(UriPartial.Authority));
        if (body is not null) request.Content = JsonContent.Create(body);
        if (bearer is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(12));
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, deadline.Token);
        using var content = await response.Content.ReadAsStreamAsync(deadline.Token);
        var buffer = new byte[path == "devices" ? 512 * 1024 + 1 : 8193];
        try
        {
            var length = await content.ReadAtLeastAsync(buffer, buffer.Length, false, deadline.Token);
            if (length == buffer.Length) throw new InvalidDataException("Authority response is too large.");
            using var result = JsonDocument.Parse(buffer.AsMemory(0, length));
            var kind = response.IsSuccessStatusCode && path == "devices" ? JsonValueKind.Array : JsonValueKind.Object;
            if (result.RootElement.ValueKind != kind) throw new InvalidDataException("Invalid authority response.");
            if (!response.IsSuccessStatusCode)
            {
                var code = result.RootElement.TryGetProperty("error", out var value) && value.ValueKind == JsonValueKind.String
                    ? value.GetString() : null;
                if ((response.StatusCode, code) is (HttpStatusCode.NotFound, "device_not_trusted" or "not_found")
                    or (HttpStatusCode.Forbidden, "reauthentication_required")
                    or (HttpStatusCode.Unauthorized, "authentication_failed")) throw new AuthorityRejected(path, code!);
                throw new LifeApiException(response.StatusCode == HttpStatusCode.TooManyRequests ? "Түр хүлээгээд дахин оролдоно уу."
                    : "Life бүртгэлийн баталгаажуулалт амжилтгүй.");
            }
            return result.RootElement.Clone();
        }
        finally { CryptographicOperations.ZeroMemory(buffer); }
    }

    public void Dispose() => http.Dispose();
}
