using Life.Core;

namespace desktop_v2.ViewModels;

internal static class LoanTiming
{
    public static string PaymentDetail(Loan loan, DateOnly today) =>
        $"Төлөх огноо {loan.DueDate:yyyy.MM.dd} · {Status(loan, today)}";

    public static string Status(Loan loan, DateOnly today) => loan.Remaining == 0 ? "Төлж дууссан" : loan.DaysUntil(today) switch
    {
        < 0 and var days => $"Хугацаа {Math.Abs(days)} хоног хэтэрсэн",
        0 => "Өнөөдөр төлөх",
        var days when loan.ReminderDue(today) => $"Сануулах · {days} хоног үлдсэн",
        var days => $"{days} хоног үлдсэн",
    };
}
