using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Life.SecurityLab;

internal static class Vault
{
    private const int MaxPlaintext = 65_536;
    private const int MaxEnvelope = 19 + ((MaxPlaintext + 16) * 4 + 2) / 3;
    private static readonly UTF8Encoding Utf8 = new(false, true);
    private static readonly Regex ValidKey = new(@"\ALA1(?:-[0-9A-F]{5}){8}\z", RegexOptions.CultureInvariant);
    private static readonly Regex ValidId = new(@"\A[a-z0-9-]{1,64}\z", RegexOptions.CultureInvariant);
    private static readonly Regex Base64 = new(@"\A[A-Za-z0-9_-]*\z", RegexOptions.CultureInvariant);

    internal sealed record Context(string Purpose, string AccountId, string RecordId, int KeyEpoch, int Revision)
    {
        internal byte[] Aad()
        {
            if (Purpose is not ("vault-key" or "balance" or "document") || !ValidId.IsMatch(AccountId) || !ValidId.IsMatch(RecordId)
                || KeyEpoch <= 0 || Revision <= 0)
            {
                throw new ArgumentException("Invalid encrypted record context");
            }
            return Encoding.ASCII.GetBytes(FormattableString.Invariant(
                $"life-security-v2\n1\n{Purpose}\n{AccountId}\n{RecordId}\n{KeyEpoch}\n{Revision}"));
        }
    }

    internal static string Encode(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    internal static byte[] Decode(string value)
    {
        if (!Base64.IsMatch(value)) throw new FormatException("Invalid base64url");
        var standard = value.Replace('-', '+').Replace('_', '/');
        var bytes = Convert.FromBase64String(standard.PadRight((standard.Length + 3) / 4 * 4, '='));
        if (Encode(bytes) != value) throw new FormatException("Noncanonical base64url");
        return bytes;
    }

    internal static (byte[] Authentication, byte[] Unlock) Derive(string password, string secretKey, byte[] salt)
    {
        if (!ValidKey.IsMatch(secretKey) || salt.Length != 16) throw new ArgumentException("Invalid account credential format");
        var passwordBytes = Utf8.GetBytes(password);
        try
        {
            if (passwordBytes.Length is < 1 or > 1024) throw new ArgumentException("Invalid password length");
            var secretBytes = Convert.FromHexString(secretKey[4..].Replace("-", ""));
            try
            {
                var stretched = Rfc2898DeriveBytes.Pbkdf2(passwordBytes, salt, 600_000, HashAlgorithmName.SHA256, 32);
                try
                {
                    byte[] DerivePurpose(string purpose) => HKDF.DeriveKey(HashAlgorithmName.SHA256, stretched, 32,
                        secretBytes, Encoding.ASCII.GetBytes($"life-security-v2/{purpose}/v1"));
                    return (DerivePurpose("auth"), DerivePurpose("unlock"));
                }
                finally { CryptographicOperations.ZeroMemory(stretched); }
            }
            finally { CryptographicOperations.ZeroMemory(secretBytes); }
        }
        finally { CryptographicOperations.ZeroMemory(passwordBytes); }
    }

    internal static string Seal(byte[] key, Context context, byte[] plaintext)
    {
        if (key.Length != 32 || plaintext.Length > MaxPlaintext) throw new ArgumentException("Invalid encryption input");
        var aad = context.Aad();
        var iv = RandomNumberGenerator.GetBytes(12);
        var combined = new byte[plaintext.Length + 16];
        using var aes = new AesGcm(key, tagSizeInBytes: 16);
        aes.Encrypt(iv, plaintext, combined.AsSpan(0, plaintext.Length), combined.AsSpan(plaintext.Length), aad);
        return $"1.{Encode(iv)}.{Encode(combined)}";
    }

    internal static byte[] Open(byte[] key, Context context, string wire)
    {
        if (key.Length != 32 || wire.Length > MaxEnvelope) throw new ArgumentException("Invalid decryption input");
        var fields = wire.Split('.');
        if (fields.Length != 3 || fields[0] != "1") throw new FormatException("Unsupported envelope");
        var iv = Decode(fields[1]);
        var combined = Decode(fields[2]);
        if (iv.Length != 12 || combined.Length is < 16 or > MaxPlaintext + 16)
        {
            throw new FormatException("Invalid encrypted record lengths");
        }
        var plaintext = new byte[combined.Length - 16];
        using var aes = new AesGcm(key, tagSizeInBytes: 16);
        aes.Decrypt(iv, combined.AsSpan(0, plaintext.Length), combined.AsSpan(plaintext.Length), plaintext, context.Aad());
        return plaintext;
    }
}
