using System.Windows;
using desktop_v2.ViewModels;

namespace desktop_v2;

public partial class TransactionDetailsWindow : Window
{
    internal TransactionDetailsWindow(TransactionRow row)
    {
        InitializeComponent();
        DataContext = row;
    }
}
