using System.Net;
using System.Net.Http.Json;
using System.Net.Http.Headers;
using System.Text.Json;

namespace Life.Core;

public interface ILifeApi
{
    Task<Snapshot> SnapshotAsync(LifeConnection connection, CancellationToken cancellationToken);
    Task<RealtimeSignature> AuthorizeRealtimeAsync(LifeConnection connection, string? channel, string socketId, CancellationToken token);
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
        using var response = await SendAsync(connection, "/api/kotlin?workspace=1", null, cancellationToken);
        if (!response.IsSuccessStatusCode)
            throw new LifeApiException($"Life серверээс HTTP {(int)response.StatusCode} алдаа ирлээ.");
        try
        {
            var snapshot = await response.Content.ReadFromJsonAsync<Snapshot>(LifeJson.Options, cancellationToken);
            return snapshot is { Ok: true, Version: 1 } && snapshot.GeneratedAt != default
                ? snapshot
                : throw new LifeApiException("Серверээс дэмжигдээгүй хувилбарын өгөгдөл ирлээ.");
        }
        catch (JsonException)
        {
            throw new LifeApiException("Серверээс буруу өгөгдөл ирлээ.");
        }
    }

    public async Task<RealtimeSignature> AuthorizeRealtimeAsync(LifeConnection connection, string? channel, string socketId, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/realtime/authorize",
            channel is null ? (object)new { socket_id = socketId } : new { channel_name = channel, socket_id = socketId },
            token, timeout: TimeSpan.FromSeconds(12));
        if (!response.IsSuccessStatusCode)
            throw new LifeApiException("Realtime subscription was declined.");
        var signature = await response.Content.ReadFromJsonAsync<RealtimeSignature>(LifeJson.Options, token);
        if (signature?.Auth is not { Length: > 0 and <= 160 } ||
            (channel is null && signature.UserData is not { Length: > 0 and <= 128 }))
            throw new LifeApiException("Realtime authorization was missing.");
        return signature;
    }

    public async Task<HeaterDocument> HeaterAsync(LifeConnection connection, HeaterWrite? write, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=status", write, token);
        if (response.StatusCode == HttpStatusCode.Conflict)
            throw new LifeApiException("Халаагуурын хуваарийг өөр төхөөрөмжөөс өөрчилсөн байна.", conflict: true);
        if (!response.IsSuccessStatusCode)
            throw new LifeApiException($"Сервер халаагуурын хуваарийг ачаалж эсвэл хадгалж чадсангүй (HTTP {(int)response.StatusCode}).",
                rejected: response.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.RequestEntityTooLarge);
        try
        {
            var result = await response.Content.ReadFromJsonAsync<HeaterDocument>(LifeJson.Options, token);
            return result is { Ok: true, Schedule: not null } ? result
                : throw new LifeApiException("Серверээс халаагуурын хуваарь ирсэнгүй.");
        }
        catch (JsonException)
        {
            throw new LifeApiException("Серверээс буруу хуваарь ирлээ.");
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
            throw new LifeApiException(reply?.Error ?? "Ангиллын өөрчлөлтийг баталгаажуулж чадсангүй.", conflict: conflict, rejected: rejected);
    }

    private sealed record ExpenseCategoryReply(bool Ok, string? Category, string? Error);

    public async Task RefreshBankAsync(LifeConnection connection, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=refresh-balance", new { }, token);
        if (!response.IsSuccessStatusCode ||
            await response.Content.ReadFromJsonAsync<RefreshBankReply>(LifeJson.Options, token) is not { Ok: true })
            throw new LifeApiException("Утас руу хүсэлт илгээж чадсангүй. Холболтоо шалгана уу.");
    }

    private sealed record RefreshBankReply(bool Ok);

    public async Task ChangeBankAsync(LifeConnection connection, BankSwitchCommand command, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=bank-switch", command, token,
            timeout: TimeSpan.FromSeconds(60));
        BankSwitchReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<BankSwitchReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Ok: true } || reply.OperationId != command.OperationId)
            throw new LifeApiException(reply?.Error ?? "Шилжилтийн төлөвийг шинэчилж шалгана уу.",
                conflict: response.StatusCode == HttpStatusCode.Conflict);
    }

    private sealed record BankSwitchReply(bool Ok, string? OperationId, string? Error);

    public async Task CreateExpenseAsync(LifeConnection connection, ExpenseCreate command, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=expense-create", command, token);
        ExpenseWriteReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<ExpenseWriteReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Version: 1, Ok: true } || reply.Id != command.OperationId
            || (reply.DifferentSource ?? false) != command.DifferentSource)
            throw new LifeApiException(reply?.Error ?? "Зарлага хадгалагдсан эсэхийг баталгаажуулж чадсангүй.",
                conflict: response.StatusCode == HttpStatusCode.Conflict,
                rejected: reply is { Version: 1, Ok: false } && (int)response.StatusCode is 400 or 409 or 413);
    }

    public async Task SaveExpenseSourceAsync(LifeConnection connection, ExpenseSourceChange change, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=expense-source", change, token);
        ExpenseWriteReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<ExpenseWriteReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Version: 1, Ok: true } || reply.Id != change.OperationId
            || reply.DifferentSource != change.DifferentSource)
            throw new LifeApiException(reply?.Error ?? "Зарлагын эх үүсвэрийг хадгалсан эсэхийг баталгаажуулж чадсангүй.",
                conflict: response.StatusCode == HttpStatusCode.Conflict, rejected: (int)response.StatusCode is >= 400 and < 500);
    }

    private sealed record ExpenseWriteReply(int Version, bool Ok, string? Id, string? Error, bool? DifferentSource);

    public async Task SaveBankRefundAsync(LifeConnection connection, BankRefundChange change, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=bank-refund", change, token);
        ExpenseWriteReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<ExpenseWriteReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Version: 1, Ok: true } || reply.Id != change.OperationId)
            throw new LifeApiException(reply?.Error ?? "Буцаалтын холбоос хадгалагдсан эсэхийг баталгаажуулж чадсангүй.",
                conflict: response.StatusCode == HttpStatusCode.Conflict, rejected: (int)response.StatusCode is >= 400 and < 500);
    }

    public async Task SaveBillAsync(LifeConnection connection, BillChange change, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=bills", change, token);
        BillReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<BillReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Ok: true } || reply.Id != (change.Id ?? change.OperationId))
            throw new LifeApiException(reply?.Error ?? "Төлбөр хадгалагдсан эсэхийг баталгаажуулж чадсангүй.",
                conflict: response.StatusCode == HttpStatusCode.Conflict, rejected: (int)response.StatusCode is >= 400 and < 500);
    }

    private sealed record BillReply(bool Ok, string? Id, string? Error);

    public async Task SaveExpenseBillPaymentAsync(LifeConnection connection, ExpenseBillPayment payment, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=expense-bill-payment", payment, token);
        ExpenseBillPaymentReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<ExpenseBillPaymentReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Ok: true } || reply.OperationId != payment.OperationId)
            throw new LifeApiException(reply?.Error ?? "Төлбөрийн холбоос хадгалагдсан эсэхийг баталгаажуулж чадсангүй.",
                conflict: response.StatusCode == HttpStatusCode.Conflict, rejected: (int)response.StatusCode is >= 400 and < 500);
    }

    private sealed record ExpenseBillPaymentReply(bool Ok, string? OperationId, string? Error);

    public async Task<string?> FinanceAsync(LifeConnection connection, FinanceChange change, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=finance-allocation", change, token,
            timeout: change.Action == "suggest-loans" ? TimeSpan.FromMinutes(3) : null);
        FinanceReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<FinanceReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Ok: true } || reply.OperationId != change.OperationId)
            throw new LifeApiException(reply?.Error ?? "Санхүүгийн хүсэлтийг баталгаажуулж чадсангүй.",
                conflict: response.StatusCode == HttpStatusCode.Conflict, rejected: (int)response.StatusCode is >= 400 and < 500);
        return reply.Recommendation;
    }

    private sealed record FinanceReply(bool Ok, string? OperationId, string? Error, string? Recommendation);

    public async Task<SalaryEstimate> PreviewSalaryAsync(LifeConnection connection, SalaryDraft entry, CancellationToken token)
    {
        var reply = await SalaryRequestAsync(connection, new { action = "preview", entry }, token);
        return reply.Estimate ?? throw new LifeApiException("Цалингийн тооцоо ирсэнгүй.");
    }

    public async Task SaveSalaryAsync(LifeConnection connection, SalaryChange change, CancellationToken token)
    {
        var reply = await SalaryRequestAsync(connection, change, token);
        if (reply.OperationId != change.OperationId || reply.Id != change.Entry.Id)
            throw new LifeApiException("Цалин хадгалагдсан эсэхийг баталгаажуулж чадсангүй.");
    }

    private sealed record SalaryReply(bool Ok, string? OperationId, string? Id, SalaryEstimate? Estimate, string? Error);

    private async Task<SalaryReply> SalaryRequestAsync(LifeConnection connection, object command, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=salary-logs", command, token);
        SalaryReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<SalaryReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Ok: true })
            throw new LifeApiException(reply?.Error ?? "Цалингийн хүсэлтийг баталгаажуулж чадсангүй.",
                conflict: response.StatusCode == HttpStatusCode.Conflict, rejected: (int)response.StatusCode is >= 400 and < 500);
        return reply;
    }

    public async Task SaveGoldHeadsAsync(LifeConnection connection, GoldHeadChange change, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=gold-heads", change, token);
        GoldHeadReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<GoldHeadReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (response.StatusCode == HttpStatusCode.Conflict)
            throw new LifeApiException("Нөөц өөрчлөгдсөн байна. Шинэчилж шалгаад дахин оролдоно уу.", conflict: true);
        if (!response.IsSuccessStatusCode || reply is not { Ok: true } || reply.OperationId != change.OperationId)
            throw new LifeApiException("Нөөц хадгалагдсаныг баталгаажуулж чадсангүй. Шинэчилж шалгана уу.");
    }

    private sealed record GoldHeadReply(bool Ok, string? OperationId);

    public async Task SaveSteamWishAsync(LifeConnection connection, SteamWishChange change, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=steam-wishlist", change, token);
        SteamWishReply? reply;
        try { reply = await response.Content.ReadFromJsonAsync<SteamWishReply>(LifeJson.Options, token); }
        catch (JsonException) { reply = null; }
        if (!response.IsSuccessStatusCode || reply is not { Ok: true } || reply.Id != change.Id)
            throw new LifeApiException(reply?.Error ?? "Өөрчлөлт хадгалагдсан эсэхийг баталгаажуулж чадсангүй.",
                conflict: response.StatusCode == HttpStatusCode.Conflict, rejected: (int)response.StatusCode is >= 400 and < 500);
    }

    private sealed record SteamWishReply(bool Ok, string? Id, string? Error);

    public async Task<SavingsDraft> SuggestSavingsAsync(LifeConnection connection, CancellationToken token, decimal? futureSalary = null)
    {
        object command = futureSalary is { } salary
            ? new { action = "suggest", futureSalary = salary }
            : new { action = "suggest" };
        var reply = await SavingsRequestAsync(connection, command, token, TimeSpan.FromMinutes(3));
        return reply.Draft is { Recommendation.ValueKind: JsonValueKind.Object, Proof.Length: > 0 } draft
            && draft.FutureSalary == futureSalary
            ? draft : throw new LifeApiException("Серверээс хадгаламжийн зөвлөмж ирсэнгүй.");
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
            throw new LifeApiException(reply?.Error ?? "Хадгаламжийн хүсэлтийг баталгаажуулж чадсангүй.",
                conflict: response.StatusCode == HttpStatusCode.Conflict, rejected: (int)response.StatusCode is >= 400 and < 500);
        return reply;
    }

    private sealed record SavingsReply(bool Ok, SavingsDraft? Draft, string? Error);

    public async Task<PcReply> DesktopAsync(LifeConnection connection, PcRequest command, string credential, CancellationToken token)
    {
        using var response = await SendAsync(connection, "/api/kotlin?module=desktop", command, token, credential);
        if (!response.IsSuccessStatusCode)
            throw new LifeApiException("Алсаас унтраах хүсэлтийг хүлээж авсангүй.", rejected: response.StatusCode == HttpStatusCode.NotFound);
        try
        {
            var reply = await response.Content.ReadFromJsonAsync<PcReply>(LifeJson.Options, token);
            return reply is { Ok: true } && reply.ServerTime > 0
                ? reply : throw new LifeApiException("Алсаас унтраах үйлчилгээнээс буруу хариу ирлээ.");
        }
        catch (JsonException)
        {
            throw new LifeApiException("Алсаас унтраах үйлчилгээнээс буруу хариу ирлээ.");
        }
    }

    private async Task<HttpResponseMessage> SendAsync(LifeConnection connection, string path, object? data,
        CancellationToken token, string? pcCredential = null, TimeSpan? timeout = null)
    {
        using var request = new HttpRequestMessage(data is null ? HttpMethod.Get : HttpMethod.Post, new Uri(connection.Server, path));
        if (connection.SessionAccess is { } v2)
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", await v2(token));
        else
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
            throw new LifeApiException("Life сервер холболтын эрхийг хүлээн авсангүй.", unauthorized: true);
        }
        if ((int)response.StatusCode is >= 300 and < 400)
        {
            response.Dispose();
            throw new LifeApiException("Сервер хүсэлтийг өөр хаяг руу чиглүүллээ. Серверийн шууд хаягийг оруулна уу.");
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
