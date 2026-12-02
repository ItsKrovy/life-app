using System.Windows.Input;

namespace desktop_v2;

public static class WorkspaceCommands
{
    public static RoutedUICommand Navigate { get; } = new();
    public static RoutedUICommand QuickExpense { get; } = new("Зарлага нэмэх", nameof(QuickExpense), typeof(WorkspaceCommands),
        [new KeyGesture(Key.N, ModifierKeys.Control | ModifierKeys.Shift)]);
}
