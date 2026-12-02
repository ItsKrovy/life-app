using System.Windows;
using System.Windows.Media;
using Microsoft.Win32;

namespace desktop_v2.Windows;

internal static class WorkspaceTheme
{
    public static void Apply(string appearance)
    {
        var app = Application.Current;
        var contrast = SystemParameters.HighContrast;
#pragma warning disable WPF0001 // Use the same Fluent theme as App.xaml for native controls.
        app.ThemeMode = appearance switch
        {
            "Light" when !contrast => ThemeMode.Light,
            "Dark" when !contrast => ThemeMode.Dark,
            _ => ThemeMode.System,
        };
#pragma warning restore WPF0001
        var dark = appearance == "Dark" || appearance == "System" &&
            Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "AppsUseLightTheme", 1) is 0;
        var resources = app.Resources;
        resources["CanvasBrush"] = contrast ? SystemColors.WindowBrush : Brush(dark ? "#101815" : "#F4F6F3");
        resources["SurfaceBrush"] = contrast ? SystemColors.WindowBrush : Brush(dark ? "#192320" : "#FFFFFF");
        resources["TextBrush"] = contrast ? SystemColors.WindowTextBrush : Brush(dark ? "#EAF2EF" : "#182522");
        resources["MutedBrush"] = contrast ? SystemColors.WindowTextBrush : Brush(dark ? "#AEC3BC" : "#51665F");
        resources["OutlineBrush"] = contrast ? SystemColors.WindowTextBrush : Brush(dark ? "#3A4A44" : "#D8E1DC");
        resources["AccentBrush"] = contrast ? SystemColors.WindowTextBrush : Brush(dark ? "#87D5C4" : "#145E52");
        resources["HighlightBrush"] = contrast ? SystemColors.HighlightBrush : Brush(dark ? "#25443C" : "#DEEEE8");
        resources["HighlightTextBrush"] = contrast ? SystemColors.HighlightTextBrush : resources["AccentBrush"];
        resources["ButtonAccentBrush"] = contrast ? SystemColors.HighlightBrush : Brush(dark ? "#87D5C4" : "#145E52");
        resources["ButtonAccentTextBrush"] = contrast ? SystemColors.HighlightTextBrush : Brush(dark ? "#132621" : "#FFFFFF");
    }

    private static SolidColorBrush Brush(string value)
    {
        var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(value));
        brush.Freeze();
        return brush;
    }
}
