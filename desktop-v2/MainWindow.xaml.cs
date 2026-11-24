using System.Windows;
using desktop_v2.ViewModels;

namespace desktop_v2;

public partial class MainWindow : Window
{
    private readonly LifeViewModel viewModel;

    internal MainWindow(LifeViewModel viewModel)
    {
        this.viewModel = viewModel;
        InitializeComponent();
        DataContext = viewModel;
        viewModel.ConnectionChanged += Secret.Clear;
    }

    internal void OpenSettings() => SettingsTab.IsSelected = true;

    internal void ShowShutdownCountdown() => Dispatcher.InvokeAsync(() =>
    {
        ShutdownStatus.BringIntoView();
        CancelShutdown.Focus();
    }, System.Windows.Threading.DispatcherPriority.Loaded);

    private void NavigationChanged(object sender, System.Windows.Controls.SelectionChangedEventArgs e)
    {
        if (e.Source == sender && HeaterTab?.IsSelected == true)
            viewModel.OpenHeaterEditor();
    }

    private async void RetryCategory(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: RecentExpenseRow row })
            await row.SaveAsync();
    }

    private async void Connect(object sender, RoutedEventArgs e)
    {
        if (await viewModel.ConnectAsync(Secret.Password))
            Secret.Clear();
    }
}
