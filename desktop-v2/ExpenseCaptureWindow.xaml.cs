using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Windows;
using desktop_v2.ViewModels;
using Life.Core;

namespace desktop_v2;

public partial class ExpenseCaptureWindow : Window
{
    private const decimal LargestAmount = 90_071_992_547_409.91m;
    private readonly LifeViewModel viewModel;
    private readonly ExpenseCapture capture;
    private ExpenseCreate? pending;
    private bool saving;

    internal string? ExpenseId { get; private set; }

    internal ExpenseCaptureWindow(LifeViewModel viewModel, ExpenseCapture capture)
    {
        this.viewModel = viewModel;
        this.capture = capture;
        pending = capture.Pending;
        InitializeComponent();
        AmountLabel.Content = $"_Дүн ({capture.Currency})";
        Amount.Text = pending?.Amount.ToString("0.##", CultureInfo.CurrentCulture) ?? "";
        Note.Text = pending?.Note ?? "";
        Category.ItemsSource = capture.Categories;
        Category.SelectedValue = pending?.Category ?? (capture.Categories.Any(item => item.Id == "food") ? "food" : capture.Categories.FirstOrDefault()?.Id);
        ExpenseDate.SelectedDate = (pending?.Date ?? capture.Date).ToDateTime(TimeOnly.MinValue);
        SourceFields.Visibility = capture.SupportsSource ? Visibility.Visible : Visibility.Collapsed;
        DifferentSource.IsChecked = pending?.DifferentSource ?? false;
        if (pending is not null) Status.Text = "Өмнөх хадгалалтын үр дүнг ижил хүсэлтээр шалгана.";
        UpdateControls();
        Loaded += (_, _) => (pending is null ? (UIElement)Amount : Save).Focus();
        Closing += (_, e) => e.Cancel = saving;
    }

    private async void SaveExpense(object sender, RoutedEventArgs e)
    {
        if (saving) return;
        var command = pending ?? ReadDraft();
        if (command is null) return;
        saving = true;
        Status.Text = pending is null ? "Хадгалж байна…" : "Хадгалалтыг шалгаж байна…";
        UpdateControls();
        try
        {
            await viewModel.SaveQuickExpenseAsync(capture.Scope, command);
            ExpenseId = command.OperationId;
            saving = false;
            DialogResult = true;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or UnauthorizedAccessException
            or CryptographicException or OperationCanceledException)
        {
            pending = viewModel.IsPendingExpense(command) ? command : null;
            Status.Text = error is LifeApiException apiError ? apiError.Message : pending is not null
                ? "Зарлага хадгалагдсан эсэхийг баталгаажуулж чадсангүй. Холбогдоод дахин шалгана уу."
                : "Хүсэлтийг Windows-д хадгалж чадсангүй. Дахин оролдоно уу.";
            saving = false;
            UpdateControls();
            if (pending is not null) Save.Focus();
        }
    }

    private ExpenseCreate? ReadDraft()
    {
        const NumberStyles style = NumberStyles.AllowDecimalPoint | NumberStyles.AllowLeadingWhite | NumberStyles.AllowTrailingWhite;
        if (!(decimal.TryParse(Amount.Text, style, CultureInfo.CurrentCulture, out var value) ||
              decimal.TryParse(Amount.Text, style, CultureInfo.InvariantCulture, out value))
            || value is <= 0 or > LargestAmount || decimal.Round(value, 2) != value)
        {
            Status.Text = "Тэгээс их дүн оруулна уу. Бутархай хэсэг хоёр хүртэл оронтой байна.";
            Amount.Focus();
            return null;
        }
        if (Category.SelectedItem is not Category category)
        {
            Status.Text = "Ангилал сонгоно уу.";
            Category.Focus();
            return null;
        }
        if (ExpenseDate.SelectedDate is not { } date || !DateTime.TryParse(ExpenseDate.Text, out var typedDate) || typedDate.Date != date.Date)
        {
            Status.Text = "Зарлагын огноог шалгана уу.";
            ExpenseDate.Focus();
            return null;
        }
        return new(Guid.NewGuid().ToString("N"), value, Note.Text.Trim(), category.Id, DateOnly.FromDateTime(date),
            capture.Currency, DifferentSource.IsChecked == true);
    }

    private void UpdateControls()
    {
        Fields.IsEnabled = !saving && pending is null;
        Save.IsEnabled = !saving;
        CloseButton.IsEnabled = !saving;
        Save.Content = pending is null ? "Хадгалах" : "Дахин шалгах";
        Heading.Text = pending is null ? "Зарлага нэмэх" : "Хадгалалтын үр дүнг шалгах";
    }
}
