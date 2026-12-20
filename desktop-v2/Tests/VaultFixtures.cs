using System.Security.Cryptography;
using System.Text.Json;
using desktop_v2.Windows;
using Life.SecurityLab;

internal static class VaultFixtures
{
    internal static async Task Run()
    {
        // WebCrypto revision 3 with an unchanged recovery wrapper. Android
        // and Tauri consume the same synthetic response.
        using var fixture = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "vault-access.json")));
        var expected = Enumerable.Repeat((byte)7, 32).ToArray();
        var syntheticSecret = "LA1" + string.Concat(Enumerable.Repeat("-00000", 8));
        if (!VaultAccess.Unwrap(fixture.RootElement, " тест ", syntheticSecret, null).SequenceEqual(expected) ||
            !VaultAccess.Unwrap(fixture.RootElement, "", "", "LV1-" + Vault.Encode(new byte[32])).SequenceEqual(expected))
            throw new Exception("Portal vault fixture is incompatible with Windows.");

        var password = Guid.NewGuid().ToString();
        var secret = "LA1-" + string.Join("-", Convert.ToHexString(RandomNumberGenerator.GetBytes(20))
            .Chunk(5).Select(chunk => new string(chunk)));
        var salt = RandomNumberGenerator.GetBytes(16);
        var accountId = Guid.NewGuid().ToString();
        var key = RandomNumberGenerator.GetBytes(32);
        var recovery = RandomNumberGenerator.GetBytes(32);
        var code = "LV1-" + Vault.Encode(recovery);
        var keys = Vault.Derive(password, secret, salt);
        var wrappedKey = Vault.Seal(keys.Unlock, new("vault-key", accountId, "credential", 1, 3), key);
        var recoveryWrappedKey = Vault.Seal(recovery, new("vault-key", accountId, "recovery", 1, 1), key);
        JsonElement Response(int revision = 3) => JsonSerializer.SerializeToElement(new
        {
            salt = Vault.Encode(salt), vault = new { accountId, revision, wrappedKey, recoveryWrappedKey }
        });
        if (!VaultAccess.Unwrap(Response(), password, secret, null).SequenceEqual(key) ||
            !VaultAccess.Unwrap(Response(), "", "", code).SequenceEqual(key))
            throw new Exception("Vault recovery did not preserve the account key.");
        using var vault = new VaultAccess();
        Task<bool> Open(string? recoveryKey, int revision = 3, int seconds = 60) => vault.Unlock(
            _ => Task.FromResult(Response(revision)), recoveryKey is null ? password : "", recoveryKey is null ? secret : "",
            recoveryKey, () => TimeSpan.FromSeconds(seconds), default);
        if (!await Open(code) || !vault.Unlocked) throw new Exception("Vault did not open.");
        await ShadowFixtures.Run(vault, key, accountId);
        vault.Lock();
        if (vault.Unlocked) throw new Exception("Manual lock failed.");
        foreach (var test in new Func<Task<bool>>[] {
            () => Open(null, 4), () => Open("LV1-" + Vault.Encode(key)), () => Open(Vault.Encode(recovery)),
            () => Open(code, seconds: 0)
        })
        {
            try { await test(); throw new Exception("Accepted invalid vault input."); }
            catch (Exception e) when (e is CryptographicException or FormatException or OperationCanceledException) { }
            if (vault.Unlocked) throw new Exception("Failed unlock retained key.");
        }
        var gate = new TaskCompletionSource<JsonElement>();
        var pending = vault.Unlock(_ => gate.Task, "", "", code, () => TimeSpan.FromMinutes(1), default);
        vault.Lock();
        gate.SetResult(Response());
        try { await pending; throw new Exception("Late unlock bypassed lock."); }
        catch (OperationCanceledException) { }
        if (vault.Unlocked) throw new Exception("Unexpected key after lock.");
        if (!await vault.Unlock(_ => Task.FromResult(Response()), "", "", code, () => TimeSpan.FromMilliseconds(25), default))
            throw new Exception("Recovery failed.");
        if (!SpinWait.SpinUntil(() => !vault.Unlocked, TimeSpan.FromSeconds(3))) throw new Exception("Expired vault stayed open.");
    }
}
