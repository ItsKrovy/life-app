using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using desktop_v2.ViewModels;

namespace desktop_v2;

public partial class GoldHeadsView : UserControl
{
    public GoldHeadsView()
    {
        InitializeComponent();
        if (!OperatingSystem.IsWindowsVersionAtLeast(10, 0, 19041))
            ImageButton.Visibility = ImageHint.Visibility = Visibility.Collapsed;
    }

    private async void ReadImage(object sender, RoutedEventArgs e)
    {
        if (DataContext is not GoldHeadEditor editor) return;
        var picker = new Microsoft.Win32.OpenFileDialog { Filter = "PNG, JPEG|*.png;*.jpg;*.jpeg" };
        if (picker.ShowDialog(Window.GetWindow(this)) == true && DataContext == editor)
            await editor.ReadImageAsync(() => OperatingSystem.IsWindowsVersionAtLeast(10, 0, 19041)
                ? Windows.GoldHeadImage.ReadAsync(picker.FileName) : Task.FromResult<string?>(null));
    }

    private async void Save(object sender, RoutedEventArgs e)
    {
        if (DataContext is GoldHeadEditor editor) await editor.SubmitAsync();
    }

    private void AmountKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter) return;
        e.Handled = true;
        Save(sender, e);
    }

    private async void Undo(object sender, RoutedEventArgs e)
    {
        if (DataContext is not GoldHeadEditor { CanUndo: true, Report: { } report } editor) return;
        var latest = report.History[0];
        if (MessageBox.Show(Window.GetWindow(this), $"{latest.Timestamp} · {latest.Total:N0} гэсэн бүртгэлийг буцаах уу?",
            "Gold Heads", MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) == MessageBoxResult.Yes
            && DataContext == editor && editor.Report?.History.FirstOrDefault()?.Id == latest.Id)
            await editor.SubmitAsync(undo: true);
    }
}
