using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace desktop_v2.Windows;

internal static class ShutdownExecutor
{
    private const uint AdjustPrivileges = 0x20;
    private const uint Query = 0x8;
    private const uint PrivilegeEnabled = 2;
    private const int NotAllAssigned = 1300;
    private const uint PlannedApplicationShutdown = 0x80040000;

    public static void Execute()
    {
        if (!OpenProcessToken(GetCurrentProcess(), AdjustPrivileges | Query, out var handle))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        using (handle)
        {
            if (!LookupPrivilegeValue(null, "SeShutdownPrivilege", out var luid))
                throw new Win32Exception(Marshal.GetLastWin32Error());
            var state = new TokenPrivileges { Count = 1, Luid = luid, Attributes = PrivilegeEnabled };
            if (!AdjustTokenPrivileges(handle, false, ref state, Marshal.SizeOf<TokenPrivileges>(), out var previous, out _)
                || Marshal.GetLastWin32Error() == NotAllAssigned)
                throw new Win32Exception(Marshal.GetLastWin32Error());

            bool accepted;
            int error;
            try
            {
                accepted = InitiateSystemShutdownEx(null, null, 0, false, false, PlannedApplicationShutdown);
                error = Marshal.GetLastWin32Error();
            }
            finally
            {
                RestoreTokenPrivileges(handle, false, ref previous, 0, IntPtr.Zero, IntPtr.Zero);
            }
            if (!accepted)
                throw new Win32Exception(error);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Luid { public uint Low; public int High; }

    [StructLayout(LayoutKind.Sequential)]
    private struct TokenPrivileges { public uint Count; public Luid Luid; public uint Attributes; }

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetCurrentProcess();
    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool OpenProcessToken(IntPtr process, uint access, out SafeAccessTokenHandle token);
    [DllImport("advapi32.dll", EntryPoint = "LookupPrivilegeValueW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool LookupPrivilegeValue(string? system, string name, out Luid luid);
    [DllImport("advapi32.dll", SetLastError = true)]
    private static extern bool AdjustTokenPrivileges(SafeAccessTokenHandle token, bool disableAll, ref TokenPrivileges state,
        int length, out TokenPrivileges previous, out int returned);
    [DllImport("advapi32.dll", EntryPoint = "AdjustTokenPrivileges")]
    private static extern bool RestoreTokenPrivileges(SafeAccessTokenHandle token, bool disableAll, ref TokenPrivileges state,
        int length, IntPtr previous, IntPtr returned);
    [DllImport("advapi32.dll", EntryPoint = "InitiateSystemShutdownExW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool InitiateSystemShutdownEx(string? computer, string? message, uint timeout,
        bool forceAppsClosed, bool reboot, uint reason);
}
