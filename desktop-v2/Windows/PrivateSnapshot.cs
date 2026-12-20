using System.IO;
using System.Text;
using System.Text.Json;
using Life.Core;
using Microsoft.ClearScript;
using Microsoft.ClearScript.V8;

namespace desktop_v2.Windows;

// Only the bundled projection runs as code. Verified document JSON is passed
// as an argument, never interpolated into JavaScript or written to a cache.
internal static class PrivateSnapshot
{
    private static readonly Lazy<string> Source = new(() =>
    {
        using var script = typeof(PrivateSnapshot).Assembly.GetManifestResourceStream("private-snapshot.js")
            ?? throw new InvalidDataException();
        using var reader = new StreamReader(script);
        return reader.ReadToEnd();
    });

    internal static Snapshot Project(byte[] rows, DateTimeOffset instant)
    {
        try
        {
            using var engine = new V8ScriptEngine(V8ScriptEngineFlags.DisableGlobalMembers);
            engine.Execute(Source.Value);
            using var project = (ScriptObject)engine.Evaluate("LifeWorkspace.project");
            var result = (string)project.Invoke(false, Encoding.UTF8.GetString(rows),
                instant.UtcDateTime.ToString("O"), LifeConnection.TimeZone);
            var data = JsonSerializer.Deserialize<Snapshot>(result, LifeJson.Options);
            return data is { Ok: true, Version: 1, Spend: not null, CalendarDate: not null } ? data
                : throw new InvalidDataException();
        }
        catch (ScriptEngineException) { throw new InvalidDataException("Invalid private workspace."); }
    }
}
