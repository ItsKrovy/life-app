using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace Life.Core;

public interface ILifeApi
{
    Task<Snapshot> SnapshotAsync(LifeConnection connection, CancellationToken cancellationToken);
}

public sealed class LifeApi : ILifeApi, IDisposable
{
    private readonly HttpClient http = new(new SocketsHttpHandler
    {
        AllowAutoRedirect = false,
        UseCookies = false,
        AutomaticDecompression = DecompressionMethods.All,
    }) { Timeout = Timeout.InfiniteTimeSpan };

    public async Task<Snapshot> SnapshotAsync(LifeConnection connection, CancellationToken cancellationToken)
    {
        using var response = await SendAsync(connection, "/api/kotlin", null, cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new LifeApiException($"The Life server returned HTTP {(int)response.StatusCode}.");
        try
        {
            var snapshot = await response.Content.ReadFromJsonAsync<Snapshot>(LifeJson.Options, cancellationToken);
            return snapshot is { Ok: true, Version: 1 } && snapshot.GeneratedAt != default
                ? snapshot
                : throw new LifeApiException("The server returned an unsupported Life snapshot.");
        }
        catch (JsonException)
        {
            throw new LifeApiException("The server returned an invalid Life snapshot.");
        }
    }

    public async Task<HeaterDocument> HeaterAsync(LifeConnection connection, HeaterWrite? write, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=status", write, token);
        if (response.StatusCode == HttpStatusCode.Conflict)
            throw new LifeApiException("The heater schedule changed on another device.", conflict: true);
        if (!response.IsSuccessStatusCode)
            throw new LifeApiException($"The server could not load or save the heater schedule (HTTP {(int)response.StatusCode}).",
                rejected: response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.RequestEntityTooLarge);
        try
        {
            var result = await response.Content.ReadFromJsonAsync<HeaterDocument>(LifeJson.Options, token);
            return result is { Ok: true, Schedule: not null } ? result
                : throw new LifeApiException("The server did not return the heater document.");
        }
        catch (JsonException)
        {
            throw new LifeApiException("The server returned an invalid heater document.");
        }
    }

    public async Task SaveExpenseCategoryAsync(LifeConnection connection, ExpenseCategoryChange change, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=expense-category", change, token);
        var conflict = response.StatusCode == HttpStatusCode.Conflict;
        var rejected = (int)response.StatusCode is >= 400 and < 500;
        ExpenseCategoryReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<ExpenseCategoryReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Ok: true } || reply.Category != change.Category)
            throw new LifeApiException(reply?.Error ?? "Could not confirm the category change.", conflict: conflict, rejected: rejected);
    }

    private sealed record ExpenseCategoryReply(bool Ok, string? Category, string? Error);

    public async Task SaveBillAsync(LifeConnection connection, BillChange change, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=bills", change, token);
        BillReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<BillReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Ok: true } || reply.Id != (change.Id ?? change.OperationId))
            throw new LifeApiException(reply?.Error ?? "Could not confirm the bill save.",
                conflict: response.StatusCode == HttpStatusCode.Conflict, rejected: (int)response.StatusCode is >= 400 and < 500);
    }

    private sealed record BillReply(bool Ok, string? Id, string? Error);

    public async Task<SavingsDraft> SuggestSavingsAsync(LifeConnection connection, CancellationToken token, decimal? futureSalary = null)
    {
        object command = futureSalary is { } salary
            ? new { action = "suggest", futureSalary = salary }
            : new { action = "suggest" };
        var reply = await SavingsRequestAsync(connection, command, token, TimeSpan.FromMinutes(3));
        return reply.Draft is { Recommendation.ValueKind: JsonValueKind.Object, Proof.Length: > 0 } draft
            && draft.FutureSalary == futureSalary
            ? draft : throw new LifeApiException("The server did not return a savings recommendation.");
    }

    public Task TransferSavingsAsync(LifeConnection connection, SavingsTransfer transfer, CancellationToken token) =>
        SavingsRequestAsync(connection, transfer, token);

    public Task SaveSavingsPlanAsync(LifeConnection connection, string operationId, SavingsDraft draft, CancellationToken token) =>
        SavingsRequestAsync(connection, new { action = "save-plan", operationId, draft }, token);

    public Task ValidateFutureSalaryPlanAsync(LifeConnection connection, SavingsDraft draft, CancellationToken token) =>
        SavingsRequestAsync(connection, new { action = "validate-future-plan", draft }, token);

    private async Task<SavingsReply> SavingsRequestAsync(LifeConnection connection, object command, CancellationToken token,
        TimeSpan? timeout = null)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=savings", command, token, timeout: timeout);
        SavingsReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<SavingsReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Ok: true })
            throw new LifeApiException(reply?.Error ?? "Could not confirm the savings request.",
                conflict: response.StatusCode == HttpStatusCode.Conflict, rejected: (int)response.StatusCode is >= 400 and < 500);
        return reply;
    }

    private sealed record SavingsReply(bool Ok, SavingsDraft? Draft, string? Error);

    public async Task<PcReply> DesktopAsync(LifeConnection connection, PcRequest command, string credential, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=desktop", command, token, credential);
        if (!response.IsSuccessStatusCode)
            throw new LifeApiException("Remote shutdown request was rejected.", rejected: response.StatusCode == HttpStatusCode.NotFound);
        try
        {
            var reply = await response.Content.ReadFromJsonAsync<PcReply>(LifeJson.Options, token);
            return reply is { Ok: true } && reply.ServerTime > 0
                ? reply : throw new LifeApiException("Remote shutdown returned an invalid response.");
        }
        catch (JsonException)
        {
            throw new LifeApiException("Remote shutdown returned an invalid response.");
        }
    }

    private async Task<HttpResponseMessage> SendAsync(LifeConnection connection, string path, object? data,
        CancellationToken token, string? pcCredential = null, TimeSpan? timeout = null)
    {
        using var request = new HttpRequestMessage(data is null ? HttpMethod.Get : HttpMethod.Post, new Uri(connection.Server, path));
        request.Headers.Add("x-mobile-secret", connection.Secret);
        request.Headers.Add("x-timezone", LifeConnection.TimeZone);
        if (pcCredential is not null)
            request.Headers.Add("x-desktop-token", pcCredential);
        if (data is not null)
            request.Content = JsonContent.Create(data, options: LifeJson.Options);
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(timeout ?? TimeSpan.FromSeconds(25));
        var response = await http.SendAsync(request, deadline.Token);
        if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            response.Dispose();
            throw new LifeApiException("The server rejected the mobile secret.", unauthorized: true);
        }
        if ((int)response.StatusCode is >= 300 and < 400)
        {
            response.Dispose();
            throw new LifeApiException("The server redirected the request. Enter its direct origin.");
        }
        return response;
    }

    public void Dispose() => http.Dispose();
}

public sealed class LifeApiException(string message, bool unauthorized = false, bool conflict = false, bool rejected = false) : Exception(message)
{
    public bool Unauthorized { get; } = unauthorized;
    public bool Conflict { get; } = conflict;
    public bool Rejected { get; } = rejected;
}
