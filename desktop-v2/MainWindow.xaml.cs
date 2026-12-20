using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using desktop_v2.ViewModels;
using Life.Core;

namespace desktop_v2;

public partial class MainWindow : Window
{
    private readonly LifeViewModel viewModel;

    internal MainWindow(LifeViewModel viewModel)
    {
        this.viewModel = viewModel;
        InitializeComponent();
        var workArea = SystemParameters.WorkArea;
        Width = Math.Clamp(workArea.Width, MinWidth, Width);
        Height = Math.Clamp(workArea.Height, MinHeight, Height);
        DataContext = viewModel;
        viewModel.ConnectionChanged += Secret.Clear;
        InitializeWorkspace();
        if (viewModel.PrivateWorkspace)
        {
            viewModel.PrivateLocked += () =>
            {
                foreach (var owned in OwnedWindows.Cast<Window>().Where(w => w is not VaultWindow).ToArray()) owned.Close();
                ClearLedgerFilters(this, new RoutedEventArgs());
            };
            IsVisibleChanged += (_, _) => { if (!IsVisible) viewModel.SetPrivateActive(false); };
        }
    }

    internal void OpenSettings() => NavigateTo(WorkspacePage.Settings);
    internal void OpenToday() => NavigateTo(WorkspacePage.Today);
    internal bool HasOpenEdits
    {
        get
        {
            using var secret = Secret.SecurePassword;
            using var password = AccountPassword.SecurePassword;
            using var accountKey = AccountKey.SecurePassword;
            using var grant = DeviceGrant.SecurePassword;
            return secret.Length != 0 || password.Length != 0 || accountKey.Length != 0 || grant.Length != 0
                || OwnedWindows.Cast<Window>().Any(item => item.IsVisible);
        }
    }

    internal void ShowShutdownCountdown() => Dispatcher.InvokeAsync(() =>
    {
        ShutdownStatus.BringIntoView();
        CancelShutdown.Focus();
    }, System.Windows.Threading.DispatcherPriority.Loaded);

    private void OpenCategoryMenu(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { DataContext: TransactionRow { CanPick: true } row } button)
            return;

        var menu = new ContextMenu
        {
            PlacementTarget = button,
            Placement = PlacementMode.Bottom,
            MinWidth = button.ActualWidth,
        };
        foreach (var option in row.Options)
        {
            var item = new MenuItem
            {
                Header = new TextBlock { Text = option.Label },
                IsChecked = option.Id == row.SelectedCategory,
            };
            item.Click += (_, _) =>
            {
                if (button.IsLoaded && ReferenceEquals(button.DataContext, row))
                    row.ChooseCategory(option.Id);
            };
            menu.Items.Add(item);
        }

        // A virtualized button can be rebound to a different transaction while the menu is open.
        void CloseOnRebind(object _, DependencyPropertyChangedEventArgs args) => menu.IsOpen = false;
        void CloseOnUnload(object _, RoutedEventArgs args) => menu.IsOpen = false;
        button.DataContextChanged += CloseOnRebind;
        button.Unloaded += CloseOnUnload;
        menu.Closed += (_, _) =>
        {
            button.DataContextChanged -= CloseOnRebind;
            button.Unloaded -= CloseOnUnload;
        };
        menu.IsOpen = true;
    }

    private async void RetryCategory(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: TransactionRow row })
            await row.SaveAsync();
    }

    private void OpenSavingsTransfer(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: SavingsAccountRow { CanTransfer: true } row } button)
            new SavingsTransferWindow(viewModel, row.Account, Equals(button.Tag, "withdraw")) { Owner = this }.ShowDialog();
    }

    private void OpenSavingsSuggestions(object sender, RoutedEventArgs e) =>
        new SavingsSuggestionsWindow(viewModel) { Owner = this }.ShowDialog();

    private void OpenLoanAction(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: string action } element)
            new LoanActionWindow(viewModel, action, element.DataContext as LoanRow) { Owner = this }.ShowDialog();
    }

    private void AllocateExpense(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: TransactionRow { ShowAllocation: true, AllocatableExpense: { } expense } })
            new LoanActionWindow(viewModel, "allocate", expense: expense) { Owner = this }.ShowDialog();
    }

    private void AddBill(object sender, RoutedEventArgs e) => OpenBill(null);

    private void EditBill(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: BillRow { Editable: { } bill } })
            OpenBill(bill);
    }

    private void OpenBill(EditableBill? bill)
    {
        if (viewModel.BillEditor is { } editor)
            new BillEditorWindow(editor, bill, viewModel.SaveBillAsync) { Owner = this }.ShowDialog();
    }

    private void OpenBillActions(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { ContextMenu: { } menu } button) return;
        menu.PlacementTarget = button;
        menu.IsOpen = true;
    }

    private void RecordBillPayment(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: BillRow { CanRecordPayment: true, Editable: { } editable } bill }
            && viewModel.CanStartBillPayment(editable))
            new BillPaymentWindow(viewModel, bill) { Owner = this }.ShowDialog();
    }

    private void LinkExpenseToBill(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: TransactionRow { ShowLinkBill: true } expense })
            new BillPaymentWindow(viewModel, expense) { Owner = this }.ShowDialog();
    }

    private void OpenSteam(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: SteamRow row })
            viewModel.OpenSteam(row.Game.AppId);
    }

    private void ManageSteamOnWeb(object sender, RoutedEventArgs e) => viewModel.ManageSteamOnWeb();

    private void EditSteamWish(object sender, RoutedEventArgs e) => OpenSteamWish(sender, deleting: false);

    private void DeleteSteamWish(object sender, RoutedEventArgs e) => OpenSteamWish(sender, deleting: true);

    private void OpenSteamWish(object sender, bool deleting)
    {
        if (sender is FrameworkElement { DataContext: SteamRow row } && viewModel.CanEditSteam)
            new SteamWishWindow(row.Game, deleting, viewModel.SaveSteamWishAsync) { Owner = this }.ShowDialog();
    }

    private async void Connect(object sender, RoutedEventArgs e)
    {
        if (await viewModel.ConnectAsync(Secret.Password))
            Secret.Clear();
    }

    private void PrivateActionClick(object sender, RoutedEventArgs e)
    {
        if (viewModel.PrivateOpen) viewModel.ForgetDashboard();
        else if (viewModel.CanOpenVault) OpenVault(sender, e);
        else OpenSettings();
    }

    private void OpenVault(object sender, RoutedEventArgs e)
    {
        if (viewModel.VaultSession is not { } active) return;
        var window = new VaultWindow(active) { Owner = this };
        if (window.ShowDialog() == true && window.Dashboard is { } dashboard && active.Vault.Unlocked)
        {
            viewModel.ShowDashboard(dashboard);
            OpenToday();
        }
        else if (viewModel.PrivateWorkspace)
        {
            viewModel.LockDashboard();
            viewModel.SetPrivateActive(IsActive);
        }
    }

    private void ManageDevices(object sender, RoutedEventArgs e)
    {
        if (viewModel.OpenDeviceManagement() is { } client)
            new DeviceAccessWindow(client, viewModel.LocalDevice) { Owner = this }.ShowDialog();
    }

    private void OpenSecurityPortal(object sender, RoutedEventArgs e) => viewModel.OpenSecurityPortal();

    private async void ConnectSecurity(object sender, RoutedEventArgs e)
    {
        var password = AccountPassword.Password;
        var secret = AccountKey.Password;
        var grant = DeviceGrant.Password.Trim();
        AccountPassword.Clear();
        AccountKey.Clear();
        DeviceGrant.Clear();
        if (await viewModel.ConnectSecurityAsync(password, secret, grant) && viewModel.PrivateOpen) OpenToday();
    }
}
