using System.Text.Json;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed record IssuerDevice(Guid Id, string Platform, DateTimeOffset Enrolled, string State, bool Trusted, bool ThisPc)
{
    internal static string ShortId(Guid id) => id.ToString("N")[..8].ToUpperInvariant();
    public string Title => $"{Platform}  ·  {ShortId(Id)}" + (ThisPc ? "  ·  Энэ компьютер" : "");
    public string Status => State switch
    {
        "active" => "Идэвхтэй",
        "idle" => "Сесс сэргээх боломжтой",
        "verify" => "Google хаягаа баталгаажуулах шаардлагатай",
        "expired" => "Хугацаа дууссан",
        _ => "Төлөв тодорхойгүй"
    };
    public string Detail => $"{Status}  ·  {TimeZoneInfo.ConvertTimeBySystemTimeZoneId(Enrolled, LifeConnection.TimeZone):yyyy.MM.dd HH:mm} бүртгүүлсэн"
        + (Trusted ? "  ·  Итгэмжлэгдсэн" : "");
    public string Action => State == "expired" ? "Жагсаалтаас хасах" : "Эрх цуцлах";
    public string Confirmation => State == "expired" ? $"{Title} төхөөрөмжийн хугацаа дууссан бүртгэлийг устгах уу?"
        : $"{Title} төхөөрөмжийн эрхийг цуцлах уу?\n\nСесс болон төхөөрөмжийн итгэмжлэл хүчингүй болно. Life-д дахин нэвтрэх шаардлагатай.";

    internal static IssuerDevice[] Read(JsonElement list, Guid? local)
    {
        // Hide the temporary administration login. The Windows grant has its own identity.
        var rows = list.EnumerateArray().Where(item => !item.GetProperty("current").GetBoolean()).Select(item =>
        {
            var id = item.GetProperty("id").GetGuid();
            var platform = item.GetProperty("platform").GetString() switch
            {
                "android" => "Android", "windows" => "Windows", "tauri" => "Tauri", "web" => "Веб хөтөч", _ => "Бусад"
            };
            return new IssuerDevice(id, platform, item.GetProperty("enrolled_at").GetDateTimeOffset(),
                item.TryGetProperty("state", out var state) ? state.GetString() ?? "" : "",
                item.TryGetProperty("trusted", out var trusted) && trusted.GetBoolean(), id == local);
        });
        return rows.OrderByDescending(row => row.ThisPc).ThenByDescending(row => row.State == "active")
            .ThenBy(row => row.State == "expired").ThenByDescending(row => row.Enrolled).ToArray();
    }
}
