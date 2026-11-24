using System.Globalization;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record SteamPrice(string Amount, string Detail)
{
    public static SteamPrice From(decimal? usdCents, decimal? rate)
    {
        if (usdCents is not { } cents)
            return new("Үнэ тодорхойгүй", "");

        var usdAmount = cents / 100m;
        var usd = usdAmount.ToString("0.00", CultureInfo.InvariantCulture) + " USD";
        if (cents == 0)
            return new("0 ₮", usd);
        if (rate is not > 0)
            return new(usd, "Төгрөгийн ханш алга");

        // Match the shared clients' currency conversion and whole-tugrug display.
        var amount = Math.Round(usdAmount * rate.Value, 2, MidpointRounding.AwayFromZero);
        var whole = Math.Round(amount, 0, MidpointRounding.AwayFromZero);
        return new(whole.ToString("#,##0", CultureInfo.InvariantCulture) + " ₮", usd);
    }
}

internal sealed record SteamRow(SteamWish Game, SteamPrice RegularPrice, SteamPrice CurrentPrice, SteamSale? Sale)
{
    public bool HasSale => Sale is not null;
    public bool HasStore => Game.AppId is > 0;
    public bool HasRegularPrice => Game.RegularPriceUsdCents is not null;
    public string Discount => Sale is { } offer ? $"−{offer.Percent}%" : "";
    public string SaleDeadline => Sale switch
    {
        { EndsAt: { } end } when Sale == Game.ManualSale => $"Дуусах өдөр · {LocalTime(end.AddTicks(-1)):yyyy.MM.dd}",
        { EndsAt: { } end } => $"Дуусах хугацаа · {LocalTime(end):yyyy.MM.dd HH:mm}",
        not null => "Дуусах хугацаа тодорхойгүй",
        _ => "",
    };

    private static DateTimeOffset LocalTime(DateTimeOffset at) =>
        TimeZoneInfo.ConvertTimeBySystemTimeZoneId(at, LifeConnection.TimeZone);

    public static SteamRow From(SteamWish game, decimal? rate, DateTimeOffset now)
    {
        var sale = game.ActiveSale(now);
        return new(game, SteamPrice.From(game.RegularPriceUsdCents, rate),
            SteamPrice.From(sale?.PriceUsdCents ?? game.RegularPriceUsdCents, rate), sale);
    }
}
