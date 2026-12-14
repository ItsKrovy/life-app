using System.Globalization;
using System.Windows;
using System.Windows.Markup;
using desktop_v2.Windows;
using Velopack;

namespace desktop_v2;

internal static class Program
{
    [STAThread]
    public static void Main(string[] args)
    {
        if (args.FirstOrDefault() == BackgroundRecovery.Watch)
        {
            BackgroundRecovery.WatchProcess(args);
            return;
        }
        VelopackApp.Build().SetAutoApplyOnStartup(false)
            .OnBeforeUninstallFastCallback(_ => LocalSettings.RemoveStartup()).Run();
        var mongolian = CultureInfo.GetCultureInfo("mn-MN");
        CultureInfo.DefaultThreadCurrentCulture = mongolian;
        CultureInfo.DefaultThreadCurrentUICulture = mongolian;
        FrameworkElement.LanguageProperty.OverrideMetadata(typeof(FrameworkElement),
            new FrameworkPropertyMetadata(XmlLanguage.GetLanguage(mongolian.IetfLanguageTag)));
        var app = new App();
        app.InitializeComponent();
        app.Run();
    }
}
