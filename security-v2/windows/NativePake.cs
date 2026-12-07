using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;

internal static class NativePake
{
    [DefaultDllImportSearchPaths(DllImportSearchPath.AssemblyDirectory | DllImportSearchPath.System32)]
    [DllImport("life_security_pake", EntryPoint = "life_pake_start", CallingConvention = CallingConvention.Cdecl)]
    private static extern int StartRaw([In] byte[] authentication, [Out] byte[] output, nuint capacity);

    [DefaultDllImportSearchPaths(DllImportSearchPath.AssemblyDirectory | DllImportSearchPath.System32)]
    [DllImport("life_security_pake", EntryPoint = "life_pake_finish", CallingConvention = CallingConvention.Cdecl)]
    private static extern int FinishRaw([In] byte[] authentication, [In] byte[] state, nuint stateSize,
        [In] byte[] response, nuint responseSize, [Out] byte[] output, nuint capacity);

    [DefaultDllImportSearchPaths(DllImportSearchPath.AssemblyDirectory | DllImportSearchPath.System32)]
    [DllImport("life_security_pake", EntryPoint = "life_pake_finish_production", CallingConvention = CallingConvention.Cdecl)]
    private static extern int FinishProduction([In] byte[] authentication, [In] byte[] state, nuint stateSize,
        [In] byte[] response, nuint responseSize, [Out] byte[] output, nuint capacity);

    internal static (string Request, string State) Start(byte[] authentication)
    {
        EnsureKey(authentication);
        var output = new byte[1024];
        try
        {
            var length = StartRaw(authentication, output, (nuint)output.Length);
            var fields = ReadOutput(output, length).Split('\n');
            if (fields.Length != 2) throw new InvalidDataException("Invalid OPAQUE output.");
            return (fields[0], fields[1]);
        }
        finally { CryptographicOperations.ZeroMemory(output); }
    }

    internal static string Finish(byte[] authentication, string clientState, string serverResponse, bool production = false)
    {
        EnsureKey(authentication);
        var state = Encoding.ASCII.GetBytes(clientState);
        var response = Encoding.ASCII.GetBytes(serverResponse);
        var output = new byte[1024];
        try
        {
            var length = production
                ? FinishProduction(authentication, state, (nuint)state.Length, response, (nuint)response.Length, output, (nuint)output.Length)
                : FinishRaw(authentication, state, (nuint)state.Length, response, (nuint)response.Length, output, (nuint)output.Length);
            return ReadOutput(output, length);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(state);
            CryptographicOperations.ZeroMemory(output);
        }
    }

    private static string ReadOutput(byte[] output, int length)
    {
        if (length <= 0 || length > output.Length) throw new CryptographicException("OPAQUE authentication failed.");
        return Encoding.ASCII.GetString(output, 0, length);
    }

    private static void EnsureKey(byte[] authentication)
    {
        if (authentication.Length != 32) throw new ArgumentException("Invalid authentication key length.");
    }
}
