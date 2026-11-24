using System.Globalization;
using System.Windows;
using System.Windows.Markup;
using Velopack;

namespace desktop_v2;

internal static class Program
{
    [STAThread]
    public static void Main()
    {
        VelopackApp.Build().SetAutoApplyOnStartup(false).Run();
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
