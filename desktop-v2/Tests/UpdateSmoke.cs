using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text.Json;
using desktop_v2.Windows;

internal static class UpdateSmoke
{
    public static async Task RunAsync(string feedPath, string markerPath)
    {
        using var key = RSA.Create(3072);
        using var feed = JsonDocument.Parse(File.ReadAllBytes(feedPath));
        const string version = "0.0.2";
        const string directory = "desktop-v2/packages/0.0.2/1-1-0123456789abcdef/";
        var payload = JsonSerializer.SerializeToUtf8Bytes(new { schema = 1, version, directory, feed = feed.RootElement });
        var signature = key.SignData(payload, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        var manifest = JsonSerializer.SerializeToUtf8Bytes(new { payload, signature });
        var invalidManifest = JsonSerializer.SerializeToUtf8Bytes(new { payload, signature = new byte[signature.Length] });
        string package = Path.Combine(Path.GetDirectoryName(feedPath)!,
            feed.RootElement.GetProperty("Assets")[0].GetProperty("FileName").GetString()!);

        using var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        var address = new Uri($"http://127.0.0.1:{((IPEndPoint)probe.LocalEndpoint).Port}/");
        probe.Stop();
        using var server = new HttpListener();
        server.Prefixes.Add(address.AbsoluteUri);
        server.Start();

        using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });
        using var updates = new DesktopUpdates(() => { }, http, address, Convert.ToBase64String(key.ExportSubjectPublicKeyInfo()));
        Check(updates.CheckCommand.CanExecute(null), "Expected a Velopack installation.");

        // Startup rejects a manifest unauthorized by the embedded key.
        updates.Check();
        await RespondAsync(server, "/desktop-v2/latest.json", invalidManifest);
        await WaitForCheckAsync(updates);
        Check(!updates.HasUpdate && updates.Message.StartsWith("Шинэчлэлтийг бэлтгэж чадсангүй"), "An invalid signature was accepted.");

        // A release signal finds the manifest, but the first transfer is truncated.
        updates.Check(version);
        await RespondAsync(server, "/desktop-v2/latest.json", manifest);
        await RespondAsync(server, "/" + directory + Path.GetFileName(package), [1, 2, 3]);
        await WaitForCheckAsync(updates);
        Check(!updates.HasUpdate && updates.Message.StartsWith("Шинэчлэлтийг бэлтгэж чадсангүй"), "A partial package was accepted.");

        // A reconnect checks the manifest with no release event and prepares a valid download.
        updates.Check();
        await RespondAsync(server, "/desktop-v2/latest.json", manifest);
        var download = await RequestAsync(server, "/" + directory + Path.GetFileName(package));
        await using (var stream = File.OpenRead(package))
        {
            download.Response.ContentLength64 = stream.Length;
            await stream.CopyToAsync(download.Response.OutputStream);
            download.Response.Close();
        }
        await WaitForCheckAsync(updates);
        Check(updates.CanApplyAutomatically, updates.Message);
        updates.Check(version);
        Check(updates.CheckCommand.CanExecute(null), "A duplicate notification started another check.");

        var defer = updates.ApplyAsync(true, () => false);
        await RespondAsync(server, "/desktop-v2/latest.json", manifest);
        Check(!await defer && updates.CanApplyAutomatically, "Open edits should defer the automatic restart.");

        var apply = updates.ApplyAsync(true, () => true, () => ["--update-smoke-restarted", markerPath]);
        await RespondAsync(server, "/desktop-v2/latest.json", manifest);
        Check(await apply && !updates.CanApplyAutomatically, "Could not hand off a single restart to Velopack.");
    }

    private static async Task WaitForCheckAsync(DesktopUpdates updates)
    {
        var deadline = DateTimeOffset.UtcNow.AddSeconds(30);
        while (!updates.CheckCommand.CanExecute(null) && DateTimeOffset.UtcNow < deadline)
            await Task.Delay(20);
        Check(updates.CheckCommand.CanExecute(null), "Update check did not finish.");
    }

    private static async Task<HttpListenerContext> RequestAsync(HttpListener server, string path)
    {
        var request = await server.GetContextAsync().WaitAsync(TimeSpan.FromSeconds(5));
        Check(request.Request.Url?.AbsolutePath == path, $"Expected request to {path}.");
        return request;
    }

    private static async Task RespondAsync(HttpListener server, string path, byte[] content)
    {
        var request = await RequestAsync(server, path);
        request.Response.ContentLength64 = content.Length;
        await request.Response.OutputStream.WriteAsync(content);
        request.Response.Close();
    }

    private static void Check(bool condition, string message)
    {
        if (!condition)
            throw new InvalidOperationException(message);
    }
}
