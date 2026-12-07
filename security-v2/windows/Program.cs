using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Life.SecurityLab;

try
{
    var development = args.Length == 2 && args[0] == "--fictional-fixture";
    if (!development && args.Length != 0) throw new ArgumentException("Invalid staging command.");
    var port = development ? 8788 : 8787;
    using var connection = new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false, UseCookies = false };
    using var http = new HttpClient(connection) { BaseAddress = new Uri($"http://127.0.0.1:{port}/api/windows/"),
        Timeout = TimeSpan.FromSeconds(12) };
    var status = await Exchange("status");
    if (status.GetProperty("environment").GetString() != "life-security-v2-fictional" ||
        status.GetProperty("profile").GetString() != "life-pbkdf2-hkdf-v1" ||
        !status.GetProperty("registered").GetBoolean())
    {
        throw new InvalidDataException("The isolated staging account must be set up first.");
    }
    string password, secret;
    if (development)
    {
        using var fixture = JsonDocument.Parse(await File.ReadAllTextAsync(args[1]));
        password = Required(fixture.RootElement, "password");
        secret = Required(fixture.RootElement, "secretKey");
    }
    else
    {
        password = ReadSecret("Staging password");
        secret = ReadSecret("Staging Secret Key");
    }

    var (authentication, unlock) = Vault.Derive(password, secret, Vault.Decode(Required(status, "salt")));
    CryptographicOperations.ZeroMemory(unlock);
    string access, refresh;
    try
    {
        var (request, state) = NativePake.Start(authentication);
        var next = await Exchange("login/start", new { request });
        var proof = NativePake.Finish(authentication, state, Required(next, "response"));
        var session = await Exchange("login/finish", new { challenge = Required(next, "challenge"), proof });
        access = Required(session, "access");
        refresh = Required(session, "refresh");
    }
    finally { CryptographicOperations.ZeroMemory(authentication); }

    try
    {
        var me = await Exchange("me", bearer: access);
        if (Required(me, "environment") != "life-security-v2-fictional" || Required(me, "platform") != "windows")
        {
            throw new InvalidDataException("Unexpected staging server.");
        }
        Console.WriteLine("Windows native OPAQUE sign-in passed for the fictional environment.");
        if (!development)
        {
            Console.WriteLine("Press Enter to end this staging session.");
            Console.ReadLine();
        }
    }
    finally { await Exchange("session/logout", new { refresh }, access); }

    async Task<JsonElement> Exchange(string path, object? body = null, string? bearer = null)
    {
        using var request = new HttpRequestMessage(body is null ? HttpMethod.Get : HttpMethod.Post, path);
        if (body is not null) request.Content = JsonContent.Create(body);
        if (bearer is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", bearer);
        using var response = await http.SendAsync(request);
        if (response.StatusCode == HttpStatusCode.Unauthorized) throw new CryptographicException("Staging authentication failed.");
        response.EnsureSuccessStatusCode();
        using var json = await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync());
        return json.RootElement.Clone();
    }
}
catch (Exception error)
{
    var message = error is HttpRequestException ? "Could not reach the isolated staging service." :
        "The staging login failed. Check the staging account, secrets and native DLL.";
    Console.Error.WriteLine(message);
    return 1;
}
return 0;

static string Required(JsonElement document, string property) =>
    document.GetProperty(property).GetString() ?? throw new InvalidDataException("Incomplete staging response.");

static string ReadSecret(string label)
{
    Console.Write(label + ": ");
    var value = new StringBuilder();
    while (true)
    {
        var input = Console.ReadKey(intercept: true);
        if (input.Key == ConsoleKey.Enter) break;
        if (input.Key == ConsoleKey.Backspace && value.Length > 0) value.Length--;
        else if (!char.IsControl(input.KeyChar) && value.Length < 1024) value.Append(input.KeyChar);
    }
    Console.WriteLine();
    return value.ToString();
}
