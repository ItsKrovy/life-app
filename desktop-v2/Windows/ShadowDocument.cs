using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Life.SecurityLab;

namespace desktop_v2.Windows;

// One complete, ordered workspace. Each AEAD tag covers its position, the
// total chunk count and a fresh batch ID, even when retrying an operation.
internal sealed record ShadowDocument(int Version, string Kind, string RecordId, int KeyEpoch, int Revision,
    string OperationId, string? Previous, string BatchId, string[] Parts)
{
    internal const string PrivateId = "life-private";
    internal bool IsPrivate() => RecordId == PrivateId;

    private const int Chunk = 65_536;
    internal const int MaxBytes = 64 * Chunk;
    internal static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase, UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true, RespectNullableAnnotations = true, AllowDuplicateProperties = false
    };

    private static string Hash(string value) => Convert.ToHexStringLower(SHA256.HashData(Encoding.ASCII.GetBytes(value)));
    internal string Digest() => Hash(string.Join("\n", Parts));

    private Vault.Context Context(string account, int index)
    {
        var id = Hash(FormattableString.Invariant($"life-shadow\n1\n{Kind}\n{RecordId}\n{OperationId}\n{Previous ?? "-"}\n{BatchId}\n{index}\n{Parts.Length}"));
        return new("document", account, id, KeyEpoch, Revision);
    }

    private void Validate(bool sms)
    {
        if (Version != 1 || KeyEpoch != 1 || Revision < 1 ||
            (sms ? Kind != "sms" || RecordId != "inbox" || Revision != 1 || Parts.Length != 1
                 : Kind != "workspace" || (RecordId != "life" && !IsPrivate())) ||
            !Regex.IsMatch(OperationId, @"\A[A-Za-z0-9_-]{16,100}\z") ||
            !Regex.IsMatch(BatchId, @"\A[a-f0-9]{32}\z") ||
            (Revision == 1 ? Previous is not null : !Regex.IsMatch(Previous ?? "", @"\A[a-f0-9]{64}\z")) ||
            Parts.Length is < 1 or > 64) throw new InvalidDataException();
    }

    internal static ShadowDocument Seal(byte[] key, string account, byte[] payload, ShadowDocument? parent, bool privateEdit = false)
    {
        if (payload.Length is < 1 or > MaxBytes) throw new InvalidDataException();
        var document = new ShadowDocument(1, "workspace", privateEdit || parent?.IsPrivate() == true ? PrivateId : "life", 1, checked((parent?.Revision ?? 0) + 1),
            Guid.NewGuid().ToString("D"), parent?.Digest(), Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16)),
            new string[(payload.Length + Chunk - 1) / Chunk]);
        for (var i = 0; i < document.Parts.Length; i++)
        {
            var part = payload.AsSpan(i * Chunk, Math.Min(Chunk, payload.Length - i * Chunk)).ToArray();
            try { document.Parts[i] = Vault.Seal(key, document.Context(account, i), part); }
            finally { CryptographicOperations.ZeroMemory(part); }
        }
        return document;
    }

    internal byte[] Open(byte[] key, string account, bool sms = false)
    {
        Validate(sms);
        var nonces = new HashSet<string>();
        using var buffer = new MemoryStream(Parts.Length * Chunk);
        try
        {
            for (var i = 0; i < Parts.Length; i++)
            {
                var wire = Parts[i];
                if (wire is null || wire.Length < 20 || !nonces.Add(wire.Substring(2, 16))) throw new InvalidDataException();
                var part = Vault.Open(key, Context(account, i), wire);
                try
                {
                    if (part.Length == 0 || (i < Parts.Length - 1 && part.Length != Chunk)) throw new InvalidDataException();
                    buffer.Write(part);
                }
                finally { CryptographicOperations.ZeroMemory(part); }
            }
            return buffer.ToArray();
        }
        finally { CryptographicOperations.ZeroMemory(buffer.GetBuffer()); }
    }
}
