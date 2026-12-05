using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Velopack;
using Velopack.Logging;
using Velopack.Sources;

namespace desktop_v2.Windows;

internal sealed class SignedReleaseSource(HttpClient http, Uri origin, string publicKey, CancellationToken lifetime, bool updateTest = false)
    : IUpdateSource
{
    private readonly Uri manifest = new(origin, "desktop-v2/latest.json");
    private string? directory;
    private const int MaxManifestSize = 64 * 1024;

    public async Task<VelopackAssetFeed> GetReleaseFeed(IVelopackLogger logger, string? appId, string channel,
        Guid? stagingId = null, VelopackAsset? latestLocalRelease = null)
    {
        // A unique URL also bypasses any cached negative response before the first release.
        var url = new UriBuilder(manifest) { Query = $"check={Guid.NewGuid():N}" }.Uri;
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.CacheControl = new() { NoCache = true, NoStore = true };
        using var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, lifetime);
        if (response.StatusCode == HttpStatusCode.NotFound)
            return new();
        response.EnsureSuccessStatusCode();
        using var bodyTimeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime);
        bodyTimeout.CancelAfter(TimeSpan.FromSeconds(30));
        await using var stream = await response.Content.ReadAsStreamAsync(bodyTimeout.Token);
        var bytes = new byte[MaxManifestSize + 1];
        var size = await stream.ReadAtLeastAsync(bytes, bytes.Length, false, bodyTimeout.Token);
        if (size > MaxManifestSize)
            throw new InvalidDataException("Шинэчлэлийн мэдээллийн файл хэт том байна.");

        using var envelope = JsonDocument.Parse(bytes.AsMemory(0, size));
        var payload = envelope.RootElement.GetProperty("payload").GetBytesFromBase64();
        var signature = envelope.RootElement.GetProperty("signature").GetBytesFromBase64();
        using var key = RSA.Create();
        key.ImportSubjectPublicKeyInfo(Convert.FromBase64String(publicKey), out _);
        if (!key.VerifyData(payload, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
            throw new CryptographicException("Шинэчлэлийн мэдээллийн гарын үсэг хүчингүй байна.");

        using var release = JsonDocument.Parse(payload);
        var root = release.RootElement;
        var version = root.GetProperty("version").GetString();
        var path = root.GetProperty("directory").GetString();
        var feed = VelopackAssetFeed.FromJson(root.GetProperty("feed").GetRawText());
        string expectedChannel = updateTest ? "security-pilot" : "stable";
        if (root.GetProperty("schema").GetInt32() != 1 || path is null ||
            !Regex.IsMatch(path, @"\Adesktop-v2/packages/[0-9]+\.[0-9]+\.[0-9]+/[0-9]+-[0-9]+-[0-9a-f]{16}/\z") ||
            !path.StartsWith($"desktop-v2/packages/{version}/", StringComparison.Ordinal) ||
            feed.Assets.Length != 1 || channel != expectedChannel ||
            feed.Assets[0] is not { Type: VelopackAssetType.Full, Size: > 0 } asset ||
            asset.PackageId != appId || asset.Version.ToString() != version ||
            asset.FileName != $"{appId}-{version}-{expectedChannel}-full.nupkg" ||
            asset.SHA256 is null || !Regex.IsMatch(asset.SHA256, @"\A[0-9A-F]{64}\z"))
            throw new InvalidDataException("Шинэчлэлийн мэдээллийн файл хүчингүй байна.");

        directory = path;
        return feed;
    }

    public async Task DownloadReleaseEntry(IVelopackLogger logger, VelopackAsset releaseEntry, string localFile,
        Action<int> progress, CancellationToken cancelToken = default)
    {
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime, cancelToken);
        timeout.CancelAfter(TimeSpan.FromMinutes(20));
        using var response = await http.GetAsync(new Uri(origin, directory + releaseEntry.FileName),
            HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        response.EnsureSuccessStatusCode();
        await using var stream = await response.Content.ReadAsStreamAsync(timeout.Token);
        await using var file = File.Create(localFile);
        var buffer = new byte[128 * 1024];
        long downloaded = 0;
        int lastProgress = -1;
        int read;
        while ((read = await stream.ReadAsync(buffer, timeout.Token)) != 0)
        {
            downloaded += read;
            if (downloaded > releaseEntry.Size)
                throw new InvalidDataException("Шинэчлэлийн багц зарласан хэмжээнээс хэтэрлээ.");
            await file.WriteAsync(buffer.AsMemory(0, read), timeout.Token);
            int percent = (int)(downloaded * 100 / releaseEntry.Size);
            if (percent != lastProgress)
                progress(lastProgress = percent);
        }
    }
}
