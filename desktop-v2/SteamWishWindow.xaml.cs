using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Windows;
using System.Windows.Media;
using Life.Core;

namespace desktop_v2;

public partial class SteamWishWindow : Window
{
    private static readonly TimeZoneInfo CalendarZone = TimeZoneInfo.FindSystemTimeZoneById(LifeConnection.TimeZone);
    private readonly SteamWish game;
    private readonly bool deleting;
    private readonly Func<SteamWishChange, Task> save;
    private SteamWishChange? pending;
    private bool saving;

    internal SteamWishWindow(SteamWish game, bool deleting, Func<SteamWishChange, Task> save)
    {
        this.game = game;
        this.deleting = deleting;
        this.save = save;
        InitializeComponent();
        Title = Heading.Text = deleting ? "Тоглоомыг устгах" : "Тоглоомын мэдээллийг засах";
        if (deleting)
        {
            Fields.Visibility = Visibility.Collapsed;
            Confirmation.Text = $"«{game.Name}» тоглоомыг хүсэлтийн жагсаалтаас устгах уу?";
            Confirmation.Visibility = Visibility.Visible;
            Save.Content = "Устгах";
            Save.Background = new SolidColorBrush(Color.FromRgb(0xA4, 0x2B, 0x4A));
            Save.Foreground = Brushes.White;
            Save.IsDefault = false;
            Loaded += (_, _) => Cancel.Focus();
            return;
        }

        GameName.Text = game.Name;
        ManualDiscount.IsChecked = game.ManualSale is not null;
        if ((game.ManualSale ?? game.ActiveSale(DateTimeOffset.UtcNow)) is { } sale)
        {
            Percent.Text = sale.Percent.ToString(CultureInfo.CurrentCulture);
            Price.Text = (sale.PriceUsdCents / 100m).ToString("0.00", CultureInfo.CurrentCulture);
            LastDay.Text = SaleLastDay(sale)?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) ?? "";
        }
        Loaded += (_, _) => GameName.Focus();
    }

    private static DateOnly? SaleLastDay(SteamSale? sale) => sale?.EndsAt is { } end
        ? DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(end.AddTicks(-1), CalendarZone).DateTime) : null;

    private SteamWishFields ReadFields()
    {
        var name = GameName.Text != game.Name ? GameName.Text.Trim() : game.Name;
        if (name.Length == 0)
            throw new ArgumentException("Тоглоомын нэрийг оруулна уу.");
        if (ManualDiscount.IsChecked != true)
            return new(name, null);

        if (!int.TryParse(Percent.Text, out var percent) || percent is < 1 or > 100 ||
            !decimal.TryParse(Price.Text, NumberStyles.Number, CultureInfo.CurrentCulture, out var price) ||
            price is < 0 or > 90071992547409.91m || price != Math.Round(price, 2))
            throw new ArgumentException("Хямдралын хувийг 1–100, үнийг бутархайн 2 хүртэл оронтой оруулна уу.");

        var input = LastDay.Text.Trim();
        var hasDate = DateOnly.TryParseExact(input, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date);
        if (!hasDate && input.Length > 0)
            throw new ArgumentException("Хямдралын сүүлийн өдрийг yyyy-MM-dd хэлбэрээр оруулна уу.");
        if (game.ManualSale is { } existing && (hasDate ? (DateOnly?)date : null) == SaleLastDay(existing) &&
            existing.Percent == percent && existing.PriceUsdCents == price * 100)
            return new(name, existing);

        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow, CalendarZone).DateTime);
        if (!hasDate || date < today || date == DateOnly.MaxValue)
            throw new ArgumentException("Хямдралын сүүлийн өдрийг өнөөдрөөс эхлэн оруулна уу.");
        var localMidnight = date.AddDays(1).ToDateTime(TimeOnly.MinValue);
        var end = new DateTimeOffset(localMidnight, CalendarZone.GetUtcOffset(localMidnight));
        return new(name, new SteamSale(percent, price * 100, end.ToUniversalTime()));
    }

    private async void SaveWish(object sender, RoutedEventArgs e)
    {
        if (saving)
            return;
        SteamWishFields? fields;
        try { fields = deleting ? null : ReadFields(); }
        catch (ArgumentException error)
        {
            Status.Text = error.Message;
            return;
        }

        if (pending is null || pending.Game != fields)
            pending = new(Guid.NewGuid().ToString("N"), game.Id, new(game.Name, game.ManualSale), fields);
        saving = true;
        Fields.IsEnabled = Cancel.IsEnabled = Save.IsEnabled = false;
        Status.Text = deleting ? "Устгаж байна…" : "Хадгалж байна…";
        try
        {
            await save(pending);
            saving = false;
            DialogResult = true;
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or IOException or OperationCanceledException)
        {
            Status.Text = error is LifeApiException
                ? error.Message : "Сервертэй холбогдож чадсангүй. Дахин оролдоно уу.";
        }
        finally
        {
            saving = false;
            Fields.IsEnabled = Cancel.IsEnabled = Save.IsEnabled = true;
        }
    }

    protected override void OnClosing(CancelEventArgs e)
    {
        base.OnClosing(e);
        if (saving)
            e.Cancel = true;
    }
}
