using System.Windows;
using desktop_v2.ViewModels;

namespace desktop_v2;

public partial class TransactionCategoryWindow : Window
{
    private readonly LifeViewModel viewModel;
    private readonly TransactionRow row;
    private readonly string? originalCategory;

    internal TransactionCategoryWindow(LifeViewModel viewModel, TransactionRow row)
    {
        this.viewModel = viewModel;
        this.row = row;
        originalCategory = row.SelectedCategory;
        InitializeComponent();
        DataContext = row;
        Categories.ItemsSource = row.Options;
        Categories.SelectedValue = originalCategory;
    }

    private void SelectionChanged(object sender, RoutedEventArgs e)
    {
        Save.IsEnabled = Categories.SelectedValue is string id && id != originalCategory;
        LinkBill.Visibility = Categories.SelectedValue is "bills" && row.CanLinkBill
            ? Visibility.Visible : Visibility.Collapsed;
    }

    private bool CanSubmit()
    {
        if (viewModel.Transactions.Contains(row) && row.CanPick && row.SelectedCategory == originalCategory &&
            row.Options.Any(option => option.Id == Categories.SelectedValue as string)) return true;
        Status.Text = "Гүйлгээ өөрчлөгдсөн байна. Цонхыг хаагаад дахин сонгоно уу.";
        return false;
    }

    private void SaveCategory(object sender, RoutedEventArgs e)
    {
        if (!CanSubmit() || Categories.SelectedValue is not string category) return;
        row.ChooseCategory(category);
        DialogResult = true;
    }

    private void ChooseBill(object sender, RoutedEventArgs e)
    {
        // The payment operation sets the category too. Cancelling must leave the expense untouched.
        if (!CanSubmit() || !row.CanLinkBill) return;
        var payment = new BillPaymentWindow(viewModel, row) { Owner = this };
        if (payment.ShowDialog() == true) DialogResult = true;
    }
}
