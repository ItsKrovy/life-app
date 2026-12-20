using System.IO;
using System.Net.WebSockets;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Life.Core;

public interface IRealtime
{
    Task RunAsync(Uri endpoint, string documentChannel, Func<string?, string, CancellationToken, Task<RealtimeSignature>> authorize,
        Action<RealtimeMessage> notify, CancellationToken cancellationToken);
}

public enum RealtimeState { Unavailable, Connecting, Subscribed, Reconnecting }
public sealed record RealtimeSignature(string? Auth, [property: JsonPropertyName("user_data")] string? UserData);
public sealed record RealtimeMessage(RealtimeState? State = null, DocumentChange? Document = null, ExpenseEvent? Expense = null,
    bool UpdatesSubscribed = false, string? ReleaseVersion = null)
{
    public void ForwardRelease(Action<string?>? check)
    {
        // A subscription (including reconnection) catches releases missed while offline.
        if (UpdatesSubscribed || ReleaseVersion is not null)
            check?.Invoke(ReleaseVersion);
    }
}

public sealed class Pusher : IRealtime
{
    public async Task RunAsync(Uri endpoint, string documentChannel, Func<string?, string, CancellationToken, Task<RealtimeSignature>> authorize,
        Action<RealtimeMessage> notify, CancellationToken cancellationToken)
    {
        var attempts = 0;
        while (!cancellationToken.IsCancellationRequested)
        {
            notify(new(attempts == 0 ? RealtimeState.Connecting : RealtimeState.Reconnecting));
            try
            {
                await ListenAsync(endpoint, documentChannel, authorize, message =>
                {
                    if (message.State == RealtimeState.Subscribed)
                        attempts = 0;
                    notify(message);
                }, cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { return; }
            catch (Exception error) when (error is WebSocketException or IOException or OperationCanceledException or HttpRequestException or LifeApiException or JsonException) { }

            notify(new(RealtimeState.Reconnecting));
            var delay = Math.Min(60, Math.Pow(2, Math.Min(attempts++, 6)));
            await Task.Delay(TimeSpan.FromSeconds(delay + Random.Shared.NextDouble()), cancellationToken);
        }
    }

    private static async Task ListenAsync(Uri endpoint, string documentChannel, Func<string?, string, CancellationToken, Task<RealtimeSignature>> authorize,
        Action<RealtimeMessage> notify, CancellationToken cancellationToken)
    {
        using var socket = new ClientWebSocket();
        socket.Options.KeepAliveInterval = TimeSpan.FromSeconds(20);
        socket.Options.KeepAliveTimeout = TimeSpan.FromSeconds(10);
        using var handshake = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        handshake.CancelAfter(TimeSpan.FromSeconds(20));
        await socket.ConnectAsync(endpoint, handshake.Token);
        bool subscribed = false;
        bool updatesSubscribed = false;
        bool requested = false;
        string? signedSocket = null;
        var eventChannel = documentChannel;
        var bytes = new byte[4096];
        using var frame = new MemoryStream();
        while (socket.State == WebSocketState.Open)
        {
            var token = subscribed ? cancellationToken : handshake.Token;
            var part = await socket.ReceiveAsync(bytes.AsMemory(), token);
            if (part.MessageType == WebSocketMessageType.Close)
                return;
            if (part.MessageType != WebSocketMessageType.Text || frame.Length + part.Count > 64 * 1024)
                throw new IOException("Unexpected Pusher frame.");
            frame.Write(bytes, 0, part.Count);
            if (!part.EndOfMessage)
                continue;
            var payload = frame.ToArray();
            frame.SetLength(0);
            try
            {
                using var json = JsonDocument.Parse(payload);
                var envelope = json.RootElement;
                var name = ReadString(envelope, "event");
                var channel = ReadString(envelope, "channel");
                if (name == "pusher:connection_established" && !requested)
                {
                    await SendAsync(socket, "pusher:subscribe", new { channel = "desktop-updates" }, token);
                    if (documentChannel == "presence-life-documents")
                    {
                        if (!envelope.TryGetProperty("data", out var connected) || connected.ValueKind != JsonValueKind.String)
                            throw new IOException("Pusher omitted the socket ID.");
                        using var info = JsonDocument.Parse(connected.GetString()!);
                        signedSocket = ReadString(info.RootElement, "socket_id") ?? throw new IOException("Invalid Pusher socket ID.");
                        var signature = await authorize(null, signedSocket, token);
                        using var user = JsonDocument.Parse(signature.UserData ?? "null");
                        if (!Guid.TryParseExact(ReadString(user.RootElement, "id"), "D", out var principal))
                            throw new IOException("Pusher omitted the authenticated device.");
                        eventChannel = $"{documentChannel}-{principal:D}";
                        await SendAsync(socket, "pusher:signin", new { auth = signature.Auth, user_data = signature.UserData }, token);
                    }
                    else
                        await SendAsync(socket, "pusher:subscribe", new { channel = documentChannel }, token);
                    requested = true;
                }
                else if (name == "pusher:signin_success" && signedSocket is { } socketId)
                {
                    signedSocket = null;
                    var signature = await authorize(eventChannel, socketId, token);
                    await SendAsync(socket, "pusher:subscribe", new { channel = eventChannel, auth = signature.Auth }, token);
                }
                else if (name == "pusher:ping")
                    await SendAsync(socket, "pusher:pong", new { }, token);
                else if (name == "pusher:error")
                    throw new IOException("Pusher reported a connection error.");
                else if (channel == eventChannel && requested)
                {
                    if (name == "pusher_internal:subscription_succeeded" && !subscribed)
                    {
                        subscribed = true;
                        notify(new(RealtimeState.Subscribed));
                    }
                    else if (subscribed && name is ("document-changed" or "expense-added") &&
                        envelope.TryGetProperty("data", out var data))
                    {
                        var message = DecodeEvent(name, data);
                        if (message is not null)
                            notify(message);
                    }
                }
                else if (channel == "desktop-updates" && requested)
                {
                    if (name == "pusher_internal:subscription_succeeded" && !updatesSubscribed)
                    {
                        updatesSubscribed = true;
                        notify(new(UpdatesSubscribed: true));
                    }
                    else if (updatesSubscribed && name == "desktop-update-available" &&
                        envelope.TryGetProperty("data", out var data))
                    {
                        var message = DecodeEvent(name, data);
                        if (message is not null)
                            notify(message);
                    }
                }
            }
            catch (JsonException) { }
        }
    }

    public static RealtimeMessage? DecodeEvent(string? name, JsonElement data)
    {
        if (name is not ("document-changed" or "expense-added" or "desktop-update-available"))
            return null;
        if (data.ValueKind == JsonValueKind.String)
        {
            using var json = JsonDocument.Parse(data.GetString()!);
            return DecodeEvent(name, json.RootElement);
        }
        if (data.ValueKind != JsonValueKind.Object)
            return null;
        return name switch
        {
            "document-changed" => new(Document: data.Deserialize<DocumentChange>(LifeJson.Options)),
            "expense-added" => new(Expense: data.Deserialize<ExpenseEvent>(LifeJson.Options)),
            _ => ReadString(data, "version") is { Length: <= 17 } version &&
                Version.TryParse(version, out var parsed) && parsed.Build >= 0 && parsed.Revision == -1 &&
                parsed.ToString() == version ? new(ReleaseVersion: version) : null,
        };
    }

    private static string? ReadString(JsonElement e, string key) =>
        e.ValueKind == JsonValueKind.Object && e.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static ValueTask SendAsync(ClientWebSocket socket, string name, object data, CancellationToken token) =>
        socket.SendAsync(JsonSerializer.SerializeToUtf8Bytes(new { @event = name, data }).AsMemory(), WebSocketMessageType.Text, true, token);
}
