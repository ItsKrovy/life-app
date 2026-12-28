using System.Globalization;

namespace Life.Core;

public sealed record SwitchReceipt(decimal Amount, decimal Balance, DateTimeOffset OccurredAt);
public sealed record BankSwitchCorrection(string Id, decimal Transfer, decimal TdbHeld, decimal Fee);
public sealed record BankSwitch(string Id, string Status, string Sender, decimal Tdb, decimal Opening,
    decimal Fee, decimal Transfer, DateTimeOffset ExpiresAt, SwitchReceipt? Outgoing, SwitchReceipt? Incoming,
    decimal? Available, decimal? Difference, decimal? BudgetOffset, BankSwitchCorrection? Correction = null)
{
    public string Summary()
    {
        if (Status == "reverted") return "Шилжилтийг буцаасан. Өмнөх SMS тохиргоо сэргэв.";
        var title = Status == "completed" ? "Голомт банк руу шилжсэн" :
            $"SMS хүлээж байна · TDB {(Outgoing is null ? "…" : "✓")} · Голомт {(Incoming is null ? "…" : "✓")}";
        var amount = Correction?.Transfer ?? Transfer;
        var detail = Correction is { } c
            ? $"Шилжүүлсэн {amount:N2} ₮ · Шимтгэл {c.Fee:N2} ₮ · TDB-ийн түгжсэн дүн {c.TdbHeld:N2} ₮" +
                $"\nTDB-ийн анхны боломжит үлдэгдлээс шилжүүлэг, шимтгэлийг хассан дүн {Tdb - amount - c.Fee:N2} ₮"
            : $"TDB {Tdb:N2} ₮ · Шимтгэл {Fee:N2} ₮ · Шилжүүлэх {Transfer:N2} ₮";
        return $"{title} · {Sender}\n{detail}" +
            $"\nГоломтын өмнөх үлдэгдэл {Opening:N2} ₮ · Хүлээгдэж буй үлдэгдэл {Opening + amount:N2} ₮" +
            (Outgoing is null ? "" : $"\nTDB SMS · Шилжүүлсэн {Outgoing.Amount:N2} ₮ · Үлдэгдэл {Outgoing.Balance:N2} ₮") +
            (Incoming is null ? "" : $"\nГоломтын SMS · Орлого {Incoming.Amount:N2} ₮ · Үлдэгдэл {Incoming.Balance:N2} ₮ · Зөрүү {Incoming.Balance - Opening - amount:N2} ₮") +
            (BudgetOffset is not null ? $"\nБаталсан үлдэгдэл {Available:N2} ₮ · Төсвөөс тусад нь тооцсон дүн {BudgetOffset:N2} ₮" :
                Correction is null ? $"\nГүйлгээ хийх хугацаа {ExpiresAt.ToLocalTime():g} хүртэл" :
                "\nДахин мөнгө бүү шилжүүлээрэй. Дутуу SMS бүрийг Үлдэгдэл шинэчлэх товчоор нөхнө үү.");
    }
}

public sealed record BankSwitchCommand(string Action, string OperationId, string CycleId, string? SwitchId,
    decimal? Tdb = null, decimal? Opening = null, decimal? Fee = null, string? Sender = null, decimal? Available = null,
    decimal? Transfer = null, decimal? TdbHeld = null, string? CorrectionId = null)
{
    public static decimal ReadAmount(string value)
    {
        if (!decimal.TryParse(value.Trim(), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var result)
            || result < 0 || decimal.Round(result, 2) != result)
            throw new FormatException("Дүнг мянгатын таслалгүй, бутархай хэсгийг цэгээр тусгаарлан оруулна уу.");
        return result;
    }
}
