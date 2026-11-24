using System.Drawing;
using Life.Core;
using Forms = System.Windows.Forms;

namespace desktop_v2.Windows;

internal sealed class Tray : IDisposable
{
    private readonly Icon icon;
    private readonly Forms.ContextMenuStrip menu = new();
    private readonly Forms.NotifyIcon tray;
    private readonly Forms.ToolStripMenuItem refreshItem;
    private readonly Forms.ToolStripMenuItem cancelItem;

    public Tray(Action open, Action settings, Action refresh, Action cancel, Action quit)
    {
        icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!) ?? (Icon)SystemIcons.Application.Clone();
        menu.Items.Add("Life нээх", null, (_, _) => open());
        menu.Items.Add("Тохиргоо", null, (_, _) => settings());
        refreshItem = new("Одоо шинэчлэх", null, (_, _) => refresh());
        menu.Items.Add(refreshItem);
        cancelItem = new("Унтраахыг цуцлах", null, (_, _) => cancel()) { Visible = false };
        menu.Items.Add(cancelItem);
        menu.Items.Add(new Forms.ToolStripSeparator());
        menu.Items.Add("Life-ийг хаах", null, (_, _) => quit());
        tray = new() { Icon = icon, Text = "Life", ContextMenuStrip = menu, Visible = true };
        tray.MouseClick += (_, e) => { if (e.Button == Forms.MouseButtons.Left) open(); };
        tray.BalloonTipClicked += (_, _) => open();
    }

    public void Update(string heater, bool connected, bool countdown)
    {
        tray.Text = $"Life · {heater}";
        refreshItem.Enabled = connected;
        cancelItem.Visible = countdown;
    }

    public void Show(Alert alert) => Show(alert.Title, alert.Body);

    public void Show(string title, string body) => tray.ShowBalloonTip(5000, title, body, Forms.ToolTipIcon.None);

    public void Dispose()
    {
        tray.Visible = false;
        tray.Dispose();
        menu.Dispose();
        icon.Dispose();
    }
}
