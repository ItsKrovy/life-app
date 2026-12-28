using System.Globalization;

namespace Life.Core;

public sealed record SwitchReceipt(decimal Amount, decimal Balance, DateTimeOffset OccurredAt);
public sealed record BankSwitchCorrection(string Id, decimal Transfer, decimal TdbHeld, decimal Fee, string? ReceiptMinute = null);
public sealed record BankSwitch(string Id, string Status, string Sender, decimal Tdb, decimal Opening,
    decimal Fee, decimal Transfer, DateTimeOffset ExpiresAt, SwitchReceipt? Outgoing, SwitchReceipt? Incoming,
    decimal? Available, decimal? Difference, decimal? BudgetOffset, BankSwitchCorrection? Correction = null,
    DateTimeOffset? StartedAt = null)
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
                Incoming is not null && Outgoing is not null ? "\nХоёр SMS бүртгэгдлээ. Үлдэгдэл, зөрүүг нягтлаад батална уу." :
                (Correction?.ReceiptMinute is { } minute
                    ? $"\nSMS хайх хугацаа · {minute.Replace('T', ' ')} цагаас 10 минут (Улаанбаатар)"
                    : $"\nSMS хайх хугацаа · {StartedAt?.ToOffset(TimeSpan.FromHours(8)):yyyy-MM-dd HH:mm:ss} – {ExpiresAt.ToOffset(TimeSpan.FromHours(8)):yyyy-MM-dd HH:mm:ss} (Улаанбаатар)") +
                "\nШилжүүлсэн бол дахин мөнгө бүү илгээгээрэй. Android → Банкны SMS → Хоёр SMS шалгах.");
    }
}

public sealed record BankSwitchCommand(string Action, string OperationId, string CycleId, string? SwitchId,
    decimal? Tdb = null, decimal? Opening = null, decimal? Fee = null, string? Sender = null, decimal? Available = null,
    decimal? Transfer = null, decimal? TdbHeld = null, string? CorrectionId = null, string? ReceiptMinute = null)
{
    public static string? ReadReceiptMinute(string value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        if (!DateTime.TryParseExact(value.Trim(), "yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture,
            DateTimeStyles.None, out var local))
            throw new FormatException("Эхний SMS-ийн огноо, цагийг yyyy-MM-dd HH:mm хэлбэрээр оруулна уу.");
        return local.ToString("yyyy-MM-ddTHH:mm", CultureInfo.InvariantCulture);
    }

    public static decimal ReadAmount(string value)
    {
        if (!decimal.TryParse(value.Trim(), NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out var result)
            || result < 0 || decimal.Round(result, 2) != result)
            throw new FormatException("Дүнг мянгатын таслалгүй, бутархай хэсгийг цэгээр тусгаарлан оруулна уу.");
        return result;
    }
}
