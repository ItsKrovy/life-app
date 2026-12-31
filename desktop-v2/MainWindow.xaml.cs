using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using desktop_v2.ViewModels;
using Life.Core;

namespace desktop_v2;

public partial class MainWindow : Window
{
    private readonly LifeViewModel viewModel;
    private bool returnAfterSignIn;

    internal MainWindow(LifeViewModel viewModel)
    {
        this.viewModel = viewModel;
        InitializeComponent();
        var workArea = SystemParameters.WorkArea;
        FitToScreen(this, workArea.Width, workArea.Height);
        DataContext = viewModel;
        viewModel.ConnectionChanged += Secret.Clear;
        InitializeWorkspace();
    }

    private static void FitToScreen(Window window, double width, double height)
    {
        window.MinWidth = Math.Min(window.MinWidth, width);
        window.MinHeight = Math.Min(window.MinHeight, height);
        window.Width = Math.Min(window.Width, width);
        window.Height = Math.Min(window.Height, height);
    }

    private bool? ShowEditor(Window dialog)
    {
        dialog.Owner = this;
        var handle = new System.Windows.Interop.WindowInteropHelper(this).Handle;
        var area = System.Windows.Forms.Screen.FromHandle(handle).WorkingArea;
        var dpi = System.Windows.Media.VisualTreeHelper.GetDpi(this);
        FitToScreen(dialog, area.Width / dpi.DpiScaleX, area.Height / dpi.DpiScaleY);
        return dialog.ShowDialog();
    }

    private async void RequestBankRefresh(object sender, RoutedEventArgs e)
    {
        var button = (Button)sender;
        button.IsEnabled = false;
        try
        {
            await viewModel.RefreshBankAsync();
            BankRefreshNotice.Text = viewModel.BankSwitchContext?.Spend.BankSwitch?.Status == "pending"
                ? "Хүсэлт илгээлээ. ✓ гарахгүй бол Android дээр Тохиргоо → Банкны SMS → Хоёр SMS шалгах товчийг дарна уу."
                : "Банкны сүүлийн SMS-ийг шалгах хүсэлтийг утас руу илгээлээ.";
        }
        catch (Exception error)
        {
            BankRefreshNotice.Text = error is LifeApiException ? error.Message : "Холболтоо шалгаад дахин оролдоно уу.";
        }
        finally { button.IsEnabled = true; }
    }

    private void OpenBankSwitch(object sender, RoutedEventArgs e)
    {
        if (viewModel.BankSwitchContext is { } context)
            ShowEditor(new BankSwitchWindow(context.Spend, command => viewModel.ChangeBankAsync(context.Scope, command)));
    }

    internal void OpenSettings(bool forSignIn = false)
    {
        NavigateTo(WorkspacePage.Settings);
        returnAfterSignIn = forSignIn;
    }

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

    private void OpenTransactionActions(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { DataContext: TransactionRow row } button) return;
        var menu = new ContextMenu { PlacementTarget = button, Placement = PlacementMode.Bottom };
        void Add(string label, Action action)
        {
            var item = new MenuItem { Header = label };
            item.Click += (_, _) =>
            {
                if (button.IsLoaded && ReferenceEquals(button.DataContext, row) && viewModel.Transactions.Contains(row))
                    action();
            };
            menu.Items.Add(item);
        }
        Add("Дэлгэрэнгүй", () => ShowEditor(new TransactionDetailsWindow(row)));
        if (row.CanManageRefund)
            Add(row.HasRefund ? "Буцаалтын холбоосыг салгах…" : "Буцаалттай холбох…", () =>
            {
                if (row.CanManageRefund) ShowEditor(new BankRefundWindow(viewModel, row));
            });
        if (row.CanPick)
            Add("Ангилал өөрчлөх…", () =>
            {
                if (row.CanPick) ShowEditor(new TransactionCategoryWindow(viewModel, row));
            });
        if (row.CanRetry)
            Add("Ангиллыг дахин хадгалах", () => _ = row.SaveAsync());
        if (row.CanLinkBill)
            Add("Төлбөртэй холбох…", () =>
            {
                if (row.CanLinkBill) ShowEditor(new BillPaymentWindow(viewModel, row));
            });
        if (row.ShowAllocation)
            Add("Хадгаламж эсвэл зээлд бүртгэх…", () =>
            {
                if (row.ShowAllocation && row.AllocatableExpense is { } expense)
                    ShowEditor(new LoanActionWindow(viewModel, "allocate", expense: expense));
            });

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

    private void OpenSavingsTransfer(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: SavingsAccountRow { CanTransfer: true } row } button)
            ShowEditor(new SavingsTransferWindow(viewModel, row.Account, Equals(button.Tag, "withdraw")));
    }

    private void OpenSavingsSuggestions(object sender, RoutedEventArgs e) =>
        ShowEditor(new SavingsSuggestionsWindow(viewModel));

    private void OpenLoanAction(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { Tag: string action } element)
            ShowEditor(new LoanActionWindow(viewModel, action, element.DataContext as LoanRow));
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
            ShowEditor(new BillEditorWindow(editor, bill, viewModel.SaveBillAsync));
    }

    private void OpenBillActions(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { ContextMenu: { } menu } button) return;
        menu.PlacementTarget = button;
        menu.IsOpen = true;
    }

    private void RecordBillPayment(object sender, RoutedEventArgs e)
    {
        if (sender is FrameworkElement { DataContext: BillRow bill }) OpenBillPayment(bill);
    }

    private void OpenBillPayment(BillRow bill)
    {
        if (bill.Editable is { } editable && viewModel.CanStartBillPayment(editable))
            ShowEditor(new BillPaymentWindow(viewModel, bill));
    }

    private void OpenSalary(object sender, RoutedEventArgs e)
    {
        if (!viewModel.CanEditSalary || viewModel.SalaryData is not { } log || sender is not Button button) return;
        var entry = (button.DataContext as SalaryRow)?.Entry;
        if (!Equals(button.Tag, "add") && (entry is null || entry.ReceivedMnt is not null ||
            log.Entries?.Contains(entry) != true)) return;
        ShowEditor(new SalaryEditorWindow(viewModel, log, entry, Equals(button.Tag, "receive")));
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
            ShowEditor(new SteamWishWindow(row.Game, deleting, viewModel.SaveSteamWishAsync));
    }

    private async void Connect(object sender, RoutedEventArgs e)
    {
        if (await viewModel.ConnectAsync(Secret.Password))
            Secret.Clear();
    }

    private void ManageDevices(object sender, RoutedEventArgs e)
    {
        if (viewModel.OpenDeviceManagement() is { } client)
            ShowEditor(new DeviceAccessWindow(client, viewModel.LocalDevice));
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
        returnAfterSignIn = true;
        await viewModel.ConnectSecurityAsync(password, secret, grant);
    }
}
