using System.Text.Json.Serialization;

namespace Life.Core;

public sealed record BankRefundChange(string OperationId, string DebitId, string CreditId, bool Linked,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ExpectedLinkedAt = null)
{
    public static bool CanChoose(Transaction row, Transaction other)
    {
        if (row.Bank is not { Id.Length: > 0 } bank || other.Bank is not { Id.Length: > 0 } partner ||
            bank.Id == partner.Id || bank.Direction == partner.Direction) return false;
        if (row.RefundPartnerId is { } linked)
            return row.RefundUnlinkable && linked == partner.Id && other.RefundPartnerId == bank.Id &&
                row.RefundLinkedAt is { Length: > 0 } at && other.RefundLinkedAt == at;
        if (!row.RefundLinkable || !other.RefundLinkable || other.RefundPartnerId is not null) return false;
        var (debit, credit) = bank.Direction == "expense" ? (bank, partner) : (partner, bank);
        return debit.Direction == "expense" && credit.Direction == "income" && debit.Amount is > 0 &&
            debit.Amount == credit.Amount && debit.Date is not null && credit.Date is not null &&
            string.CompareOrdinal(debit.Date, credit.Date) <= 0;
    }

    public static BankRefundChange Create(Transaction row, Transaction other)
    {
        if (!CanChoose(row, other)) throw new ArgumentException("Гүйлгээ өөрчлөгдсөн байна. Жагсаалтаа шинэчилнэ үү.");
        var (debit, credit) = row.Bank!.Direction == "expense" ? (row.Bank, other.Bank!) : (other.Bank!, row.Bank);
        return new(Guid.NewGuid().ToString("N"), debit.Id!, credit.Id!, row.RefundPartnerId is null, row.RefundLinkedAt);
    }
}
