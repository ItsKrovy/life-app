using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;

namespace desktop_v2.Windows;

internal static class BackgroundRecovery
{
    internal const string Watch = "--watch-life";
    internal const string Supervised = "--supervised";

    internal static void Start()
    {
        using var current = Process.GetCurrentProcess();
        using var watcher = Launch(Watch, current.Id.ToString(CultureInfo.InvariantCulture),
            current.StartTime.ToUniversalTime().Ticks.ToString(CultureInfo.InvariantCulture));
    }

    internal static void WatchProcess(string[] args)
    {
        if (args.Length != 3 || !int.TryParse(args[1], CultureInfo.InvariantCulture, out var pid) ||
            !long.TryParse(args[2], CultureInfo.InvariantCulture, out var started)) return;
        try
        {
            using var initial = Process.GetProcessById(pid);
            // Keep the handle open so ExitCode remains available after the process exits.
            _ = initial.SafeHandle;
            if (initial.StartTime.ToUniversalTime().Ticks != started ||
                !string.Equals(initial.MainModule?.FileName, Environment.ProcessPath, StringComparison.OrdinalIgnoreCase)) return;
            initial.WaitForExit();
            var exitCode = initial.ExitCode;
            var delay = TimeSpan.FromSeconds(5);
            while (exitCode != 0)
            {
                Thread.Sleep(delay);
                var launch = Stopwatch.GetTimestamp();
                using var next = Launch("--background", Supervised);
                if (next is null) return;
                next.WaitForExit();
                exitCode = next.ExitCode;
                delay = Stopwatch.GetElapsedTime(launch) >= TimeSpan.FromMinutes(2)
                    ? TimeSpan.FromSeconds(5) : TimeSpan.FromSeconds(Math.Min(delay.TotalSeconds * 2, 120));
            }
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException or Win32Exception)
        {
            Trace.TraceWarning("Life background recovery could not monitor its process.");
        }
    }

    private static Process? Launch(params string[] args)
    {
        var start = new ProcessStartInfo(Environment.ProcessPath!) { UseShellExecute = false, CreateNoWindow = true };
        foreach (var arg in args) start.ArgumentList.Add(arg);
        return Process.Start(start);
    }
}
