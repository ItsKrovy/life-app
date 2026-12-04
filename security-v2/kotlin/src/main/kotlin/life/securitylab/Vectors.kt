package life.securitylab

import java.io.File
import javax.crypto.AEADBadTagException

// Reads only the synthetic cross-platform fixture.
fun main(args: Array<String>) {
    require(args.size == 2)
    val lines = File(args[0]).readLines()
    require(lines.size == 6)
    val (password, secret, salt, authentication, wrapper) = lines
    val balance = lines[5]
    val keys = Vault.derive(Vault.decode(password).toString(Charsets.UTF_8), secret, Vault.decode(salt))
    check(Vault.encode(keys.authentication) == authentication)
    val wrapContext = Vault.Context("vault-key", "fictional", "default-vault", 1, 1)
    val balanceContext = Vault.Context("balance", "fictional", "spending", 1, 1)
    val vaultKey = Vault.open(keys.unlock, wrapContext, wrapper)
    check(vaultKey.size == 32)
    val plaintext = Vault.open(vaultKey, balanceContext, balance)
    check(plaintext.toString(Charsets.US_ASCII) == "MNT\n-4139627")
    try {
        Vault.open(vaultKey, balanceContext.copy(revision = 2), balance)
        error("Accepted the wrong revision")
    } catch (_: AEADBadTagException) {
        // Different record context invalidates the authentication tag.
    }
    File(args[1]).writeText(Vault.seal(keys.unlock, wrapContext, vaultKey) + "\n"
        + Vault.seal(vaultKey, balanceContext, plaintext) + "\n")
}
