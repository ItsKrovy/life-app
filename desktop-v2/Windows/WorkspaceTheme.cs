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
        resources["CanvasBrush"] = contrast ? SystemColors.WindowBrush : Brush(dark ? "#101521" : "#F5F7FB");
        resources["SurfaceBrush"] = contrast ? SystemColors.WindowBrush : Brush(dark ? "#1A2132" : "#FFFFFF");
        resources["TextBrush"] = contrast ? SystemColors.WindowTextBrush : Brush(dark ? "#F2F5FF" : "#171F36");
        resources["MutedBrush"] = contrast ? SystemColors.WindowTextBrush : Brush(dark ? "#A4B0C8" : "#64718B");
        resources["OutlineBrush"] = contrast ? SystemColors.WindowTextBrush : Brush(dark ? "#2B354C" : "#E6EAF2");
        resources["AccentBrush"] = contrast ? SystemColors.WindowTextBrush : Brush(dark ? "#86A2FF" : "#3557EF");
        resources["HighlightBrush"] = contrast ? SystemColors.HighlightBrush : Brush(dark ? "#23345D" : "#ECF1FF");
        resources["HighlightTextBrush"] = contrast ? SystemColors.HighlightTextBrush : resources["AccentBrush"];
        resources["ButtonAccentBrush"] = contrast ? SystemColors.HighlightBrush : Brush(dark ? "#86A2FF" : "#3557EF");
        resources["ButtonAccentTextBrush"] = contrast ? SystemColors.HighlightTextBrush : Brush(dark ? "#101521" : "#FFFFFF");
    }

    private static SolidColorBrush Brush(string value)
    {
        var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(value));
        brush.Freeze();
        return brush;
    }
}
