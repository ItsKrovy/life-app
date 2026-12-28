using System.ComponentModel;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using System.Windows.Input;
using Life.Core;
using desktop_v2.ViewModels;
using desktop_v2.Windows;

namespace desktop_v2;

public partial class MainWindow
{
    private readonly Stack<WorkspacePage> back = new();
    private readonly Stack<WorkspacePage> forward = new();
    private Dictionary<WorkspacePage, ContentControl>? pages;
    private WorkspacePage currentPage;
    private bool compact;
    private string? soughtExpense;
    private DateOnly? ledgerDay;

    private void InitializeWorkspace()
    {
        pages = new()
        {
            [WorkspacePage.Today] = TodayPage, [WorkspacePage.Spend] = SpendPage,
            [WorkspacePage.Transactions] = TransactionsPage, [WorkspacePage.Savings] = SavingsPage,
            [WorkspacePage.Loans] = LoansPage,
            [WorkspacePage.GoldHeads] = GoldHeadsPage,
            [WorkspacePage.Bills] = BillsPage, [WorkspacePage.Activity] = ActivityPage,
            [WorkspacePage.Salary] = SalaryPage, [WorkspacePage.Steam] = SteamPage,
            [WorkspacePage.Heater] = HeaterPage, [WorkspacePage.Settings] = SettingsPage,
        };
        var navigation = new ListCollectionView(WorkspaceRoute.All.ToArray());
        navigation.GroupDescriptions.Add(new PropertyGroupDescription(nameof(WorkspaceRoute.Group)));
        Navigation.ItemsSource = navigation;
        ShowPage(WorkspacePage.Today);
        SetLedgerRows();
        viewModel.PropertyChanged += WorkspaceDataChanged;
        viewModel.ConnectionChanged += () =>
        {
            ClearLedgerContext();
            // Manual sign-in and automatic recovery both arrive here after the hub accepted the snapshot.
            if (returnAfterSignIn && viewModel.IsConnected) OpenToday();
            returnAfterSignIn = false;
        };
        Loaded += RestoreSavedBounds;
    }

    private void RestoreSavedBounds(object sender, RoutedEventArgs e)
    {
        Loaded -= RestoreSavedBounds;
        viewModel.ReadWindowBounds()?.Restore(this);
    }

    internal void RememberBounds()
    {
        if (IsVisible && WindowBounds.Capture(this) is { } bounds)
            viewModel.SaveWindowBounds(bounds);
    }

    private void WorkspaceDataChanged(object? sender, PropertyChangedEventArgs e)
    {
        if (e.PropertyName == nameof(LifeViewModel.CanOpenExpenseCapture))
            CommandManager.InvalidateRequerySuggested();
        if (e.PropertyName == nameof(LifeViewModel.Transactions)) SetLedgerRows();
        if (e.PropertyName == nameof(LifeViewModel.CalendarDate) && ledgerDay != viewModel.LedgerCalendarDate)
        {
            ledgerDay = viewModel.LedgerCalendarDate;
            if (LedgerPeriod.SelectedIndex > 0) RefreshLedgerFilter();
        }
    }

    private void NavigateCommand(object sender, ExecutedRoutedEventArgs e)
    {
        if (e.Parameter is WorkspacePage page) NavigateTo(page, focusContent: true);
    }

    private void NavigationChanged(object sender, SelectionChangedEventArgs e)
    {
        if (!compact && e.Source == sender && Navigation.SelectedItem is WorkspaceRoute route)
            NavigateTo(route.Page);
    }

    private void NavigationMouseUp(object sender, MouseButtonEventArgs e)
    {
        if (compact && e.OriginalSource is DependencyObject source && ItemsControl.ContainerFromElement(Navigation, source) is ListBoxItem
            { DataContext: WorkspaceRoute route })
            NavigateTo(route.Page, focusContent: true);
    }

    private void NavigationKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter && Navigation.SelectedItem is WorkspaceRoute route)
        {
            NavigateTo(route.Page, focusContent: true);
            e.Handled = true;
        }
    }

    private void NavigateTo(WorkspacePage page, bool focusContent = false)
    {
        if (pages is null) return;
        if (page != currentPage)
        {
            back.Push(currentPage);
            forward.Clear();
            ShowPage(page);
        }
        if (compact) Rail.Visibility = Visibility.Collapsed;
        if (focusContent) pages[page].MoveFocus(new TraversalRequest(FocusNavigationDirection.First));
    }

    private void ShowPage(WorkspacePage page)
    {
        if (pages is null) return;
        returnAfterSignIn = false;
        pages[currentPage].Visibility = Visibility.Collapsed;
        currentPage = page;
        pages[page].Visibility = Visibility.Visible;
        Navigation.SelectedItem = WorkspaceRoute.All.First(route => route.Page == page);
        if (page == WorkspacePage.Heater) viewModel.OpenHeaterEditor();
        BackButton.IsEnabled = back.Count != 0;
        ForwardButton.IsEnabled = forward.Count != 0;
        CommandManager.InvalidateRequerySuggested();
    }

    private void MoveHistory(Stack<WorkspacePage> from, Stack<WorkspacePage> to)
    {
        if (!from.TryPop(out var page)) return;
        to.Push(currentPage);
        ShowPage(page);
    }

    private void BackClick(object sender, RoutedEventArgs e) => MoveHistory(back, forward);
    private void ForwardClick(object sender, RoutedEventArgs e) => MoveHistory(forward, back);
    private void GoBack(object sender, ExecutedRoutedEventArgs e) => BackClick(sender, e);
    private void GoForward(object sender, ExecutedRoutedEventArgs e) => ForwardClick(sender, e);
    private void CanGoBack(object sender, CanExecuteRoutedEventArgs e) => e.CanExecute = back.Count != 0;
    private void CanGoForward(object sender, CanExecuteRoutedEventArgs e) => e.CanExecute = forward.Count != 0;

    private void WorkspaceSizeChanged(object sender, SizeChangedEventArgs e)
    {
        if (Rail is null) return;
        var narrow = e.NewSize.Width < 1120;
        if (compact == narrow) return;
        compact = narrow;
        Navigation.SelectedItem = WorkspaceRoute.All.First(route => route.Page == currentPage);
        RailColumn.Width = new GridLength(narrow ? 0 : 216);
        NavMenu.Visibility = narrow ? Visibility.Visible : Visibility.Collapsed;
        Rail.Visibility = narrow ? Visibility.Collapsed : Visibility.Visible;
    }

    private void ToggleNavigation(object sender, RoutedEventArgs e)
    {
        Rail.Visibility = Rail.IsVisible ? Visibility.Collapsed : Visibility.Visible;
        if (Rail.IsVisible)
        {
            Navigation.SelectedItem = WorkspaceRoute.All.First(route => route.Page == currentPage);
            Navigation.ScrollIntoView(Navigation.SelectedItem);
            Navigation.Focus();
        }
    }

    private void PagesMouseDown(object sender, MouseButtonEventArgs e)
    {
        if (compact) Rail.Visibility = Visibility.Collapsed;
    }

    private void WorkspaceKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.K && Keyboard.Modifiers == ModifierKeys.Control)
        {
            e.Handled = true;
            ShowPalette();
        }
        else if (e.Key == Key.Escape && compact && Rail.IsVisible)
        {
            e.Handled = true;
            Rail.Visibility = Visibility.Collapsed;
            NavMenu.Focus();
        }
    }

    private void OpenCommandPalette(object sender, RoutedEventArgs e) => ShowPalette();

    private void ShowPalette()
    {
        var items = WorkspaceRoute.All.Select(route => new PaletteItem(route.Title, route.Group, route.Aliases,
            () => NavigateTo(route.Page, focusContent: true))).ToList();
        if (viewModel.CanOpenExpenseCapture)
            items.Insert(0, new(viewModel.ExpenseCaptureLabel, "Зарлага", ["Add expense", "Quick capture"], OpenExpense));
        if (viewModel.RefreshCommand.CanExecute(null))
            items.Add(new("Мэдээлэл шинэчлэх", "Синк", ["Refresh", "Sync", "Retry"], () => viewModel.RefreshCommand.Execute(null)));
        foreach (var bill in viewModel.Bills.Where(row => row.CanRecordPayment))
            items.Add(new($"Төлсөнд тооцох · {bill.Description}", $"{bill.Detail} · {bill.Amount}",
                [$"08 {bill.Description}", $"bill {bill.Description}"], () => OpenBillPayment(bill)));
        IEnumerable<PaletteItem> FindTransactions(string query) => viewModel.Transactions
            .Where(row => row.MatchesSearch(query)).Take(8)
            .Select(row => new PaletteItem(row.Title, $"{row.Date}  ·  {row.Amount}", [], () =>
            {
                if (viewModel.Transactions.Contains(row))
                    ShowEditor(new TransactionDetailsWindow(row));
            }));
        var palette = new CommandPaletteWindow(items, FindTransactions);
        if (ShowEditor(palette) == true) palette.Chosen?.Invoke();
    }

    private void GoToSettingsSection(object sender, RoutedEventArgs e)
    {
        if (sender is Button { Tag: string name } && FindName(name) is FrameworkElement section)
        {
            if (section != ConnectionSection) returnAfterSignIn = false;
            section.BringIntoView();
            section.Focus();
        }
    }

    private void CanOpenExpenseCommand(object sender, CanExecuteRoutedEventArgs e) => e.CanExecute = viewModel.CanOpenExpenseCapture;
    private void OpenExpenseCommand(object sender, ExecutedRoutedEventArgs e) => OpenExpense();

    private void OpenExpense()
    {
        if (viewModel.GetExpenseCapture() is not { } capture) return;
        var editor = new ExpenseCaptureWindow(viewModel, capture);
        if (ShowEditor(editor) != true || editor.ExpenseId is not { } id) return;
        ExpenseSavedText.Text = "Зарлага хадгалагдлаа.";
        ExpenseSaved.Visibility = Visibility.Visible;
        OpenSavedExpenseButton.Tag = id;
    }

    private void OpenSavedExpense(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: string id }) return;
        ClearLedgerFilters(sender, e);
        soughtExpense = id;
        NavigateTo(WorkspacePage.Transactions);
        UpdateLedgerView();
    }

    private void DismissExpenseStatus(object sender, RoutedEventArgs e) => ExpenseSaved.Visibility = Visibility.Collapsed;

    private void LedgerKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter && Keyboard.FocusedElement is ListBoxItem)
        {
            ShowTransactionDetails(sender, e);
            e.Handled = true;
        }
    }

    private void ShowTransactionDetails(object sender, RoutedEventArgs e)
    {
        if (BankRows.SelectedItem is TransactionRow row)
            ShowEditor(new TransactionDetailsWindow(row));
    }

    private void FilterLedger(object sender, RoutedEventArgs e) => RefreshLedgerFilter();

    private void RefreshLedgerFilter()
    {
        if (BankRows?.ItemsSource is not ListCollectionView view) return;
        view.Refresh();
        UpdateLedgerView();
    }

    private bool MatchesLedger(object item)
    {
        if (item is not TransactionRow row) return false;
        if (LedgerDirection.SelectedIndex == 1 && row.IsCredit || LedgerDirection.SelectedIndex == 2 && !row.IsCredit) return false;
        if (LedgerSource.SelectedIndex == 1 && !row.IsBank || LedgerSource.SelectedIndex == 2 && row.IsBank) return false;
        if (LedgerPeriod.SelectedIndex > 0 && viewModel.LedgerCalendarDate is { } today)
        {
            if (!DateOnly.TryParseExact(row.Date, "yyyy.MM.dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day)) return false;
            var window = LedgerPeriod.SelectedIndex == 1 ? 7 : 30;
            var age = today.DayNumber - day.DayNumber;
            if (age < 0 || age >= window) return false;
        }
        return row.MatchesSearch(LedgerSearch.Text.Trim());
    }

    private void ClearLedgerFilters(object sender, RoutedEventArgs e)
    {
        LedgerSearch.Clear();
        LedgerDirection.SelectedIndex = 0;
        LedgerSource.SelectedIndex = 0;
        LedgerPeriod.SelectedIndex = 0;
    }

    private void ClearLedgerContext()
    {
        soughtExpense = null;
        ExpenseSaved.Visibility = Visibility.Collapsed;
    }

    private void SetLedgerRows()
    {
        var selected = BankRows.SelectedItem;
        var view = new ListCollectionView(viewModel.Transactions) { Filter = MatchesLedger };
        BankRows.ItemsSource = view;
        if (selected is not null && view.Contains(selected))
        {
            BankRows.SelectedItem = selected;
            BankRows.ScrollIntoView(selected);
        }
        UpdateLedgerView();
    }

    private void UpdateLedgerView()
    {
        LedgerNoMatches.Visibility = viewModel.HasLedgerRows && !BankRows.HasItems ? Visibility.Visible : Visibility.Collapsed;
        if (soughtExpense is not { } id || currentPage != WorkspacePage.Transactions) return;
        if (BankRows.Items.Cast<TransactionRow>().FirstOrDefault(row => !row.BankOnly && row.Id == id) is { } row)
        {
            BankRows.SelectedItem = row;
            BankRows.ScrollIntoView(row);
            BankRows.Focus();
            soughtExpense = null;
        }
    }
}
