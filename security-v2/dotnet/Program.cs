using System.Security.Cryptography;
using System.Text;
using Life.SecurityLab;

// Reads only the synthetic cross-platform fixture.
if (args.Length != 2) throw new ArgumentException("Expected an input and output fixture");
var lines = File.ReadAllLines(args[0]);
if (lines.Length != 6) throw new FormatException("Invalid fixture");
var (authentication, unlock) = Vault.Derive(Encoding.UTF8.GetString(Vault.Decode(lines[0])), lines[1], Vault.Decode(lines[2]));
if (Vault.Encode(authentication) != lines[3]) throw new InvalidDataException("Authentication key mismatch");
var wrapContext = new Vault.Context("vault-key", "fictional", "default-vault", 1, 1);
var balanceContext = new Vault.Context("balance", "fictional", "spending", 1, 1);
var vaultKey = Vault.Open(unlock, wrapContext, lines[4]);
if (vaultKey.Length != 32) throw new InvalidDataException("Vault key length mismatch");
var plaintext = Vault.Open(vaultKey, balanceContext, lines[5]);
if (Encoding.ASCII.GetString(plaintext) != "MNT\n-4139627") throw new InvalidDataException("Balance mismatch");
try
{
    Vault.Open(vaultKey, balanceContext with { Revision = 2 }, lines[5]);
    throw new InvalidDataException("Accepted the wrong revision");
}
catch (AuthenticationTagMismatchException) { }

File.WriteAllLines(args[1], [Vault.Seal(unlock, wrapContext, vaultKey), Vault.Seal(vaultKey, balanceContext, plaintext)]);
