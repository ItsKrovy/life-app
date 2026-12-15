using System.IO;

namespace desktop_v2.Windows;

internal sealed class AuthorityRejected(string path, string code) : IOException("Authority rejected the device request.")
{
    internal string Code { get; } = code;

    // A rejected access grant or a spent challenge says nothing about the saved renewal credential.
    internal bool RejectsRenewal => Code == "authentication_failed" && path is "session/refresh" or "device/trust";
}
