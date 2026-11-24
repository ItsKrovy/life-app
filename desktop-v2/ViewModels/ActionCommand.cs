using System.Windows.Input;

namespace desktop_v2.ViewModels;

internal sealed class ActionCommand(Action run, Func<bool>? allowed = null) : ICommand
{
    public event EventHandler? CanExecuteChanged;
    public bool CanExecute(object? parameter) => allowed?.Invoke() ?? true;
    public void Execute(object? parameter) => run();
    public void Update() => CanExecuteChanged?.Invoke(this, EventArgs.Empty);
}
