using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;

namespace desktop_v2;

internal sealed record PaletteItem(string Title, string Detail, string[] Aliases, Action Invoke)
{
    public int Rank(string text)
    {
        const StringComparison compare = StringComparison.CurrentCultureIgnoreCase;
        if (Title.Equals(text, compare) || Aliases.Any(alias => alias.Equals(text, compare))) return 0;
        if (Title.StartsWith(text, compare) || Aliases.Any(alias => alias.StartsWith(text, compare))) return 1;
        if (Title.Contains(text, compare) || Aliases.Any(alias => alias.Contains(text, compare))) return 2;
        if (Detail.Contains(text, compare)) return 3;
        return int.MaxValue;
    }
}

public partial class CommandPaletteWindow : Window
{
    private readonly IReadOnlyList<PaletteItem> items;

    private readonly Func<string, IEnumerable<PaletteItem>> findTransactions;

    internal Action? Chosen { get; private set; }

    internal CommandPaletteWindow(IReadOnlyList<PaletteItem> items, Func<string, IEnumerable<PaletteItem>> findTransactions)
    {
        this.items = items;
        this.findTransactions = findTransactions;
        InitializeComponent();
        RefreshResults();
        Loaded += (_, _) => Query.Focus();
    }

    private void QueryChanged(object sender, TextChangedEventArgs e) => RefreshResults();

    private void RefreshResults()
    {
        if (Results is null || NoResults is null) return;
        var query = Query.Text.Trim();
        Results.ItemsSource = query.Length == 0 ? items : items.Select(item => (Item: item, Rank: item.Rank(query)))
            .Where(match => match.Rank < int.MaxValue).OrderBy(match => match.Rank).Select(match => match.Item)
            .Concat(query.Length >= 2 ? findTransactions(query) : []).ToArray();
        Results.SelectedIndex = Results.HasItems ? 0 : -1;
        NoResults.Visibility = Results.HasItems ? Visibility.Collapsed : Visibility.Visible;
    }

    private void PaletteKeyDown(object sender, KeyEventArgs e)
    {
        switch (e.Key)
        {
            case Key.Escape:
                DialogResult = false;
                break;
            case Key.Enter:
                Choose();
                break;
            case Key.Up or Key.Down when Query.IsKeyboardFocusWithin && Results.HasItems:
                var offset = e.Key == Key.Down ? 1 : -1;
                Results.SelectedIndex = Math.Clamp(Results.SelectedIndex + offset, 0, Results.Items.Count - 1);
                Results.ScrollIntoView(Results.SelectedItem);
                break;
            default:
                return;
        }
        e.Handled = true;
    }

    private void ResultDoubleClick(object sender, MouseButtonEventArgs e)
    {
        if (e.OriginalSource is DependencyObject source && ItemsControl.ContainerFromElement(Results, source) is ListBoxItem
            { DataContext: PaletteItem item })
        {
            Results.SelectedItem = item;
            Choose();
        }
    }

    private void Choose()
    {
        if (Results.SelectedItem is not PaletteItem item) return;
        Chosen = item.Invoke;
        DialogResult = true;
    }
}
