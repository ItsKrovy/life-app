using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;
using Forms = System.Windows.Forms;

namespace desktop_v2.Windows;

internal sealed record WindowBounds(int Left, int Top, int Right, int Bottom, bool Maximized)
{
    public static WindowBounds? Capture(Window window)
    {
        var placement = new Placement { Length = Marshal.SizeOf<Placement>() };
        if (!GetWindowPlacement(new WindowInteropHelper(window).Handle, ref placement)) return null;
        var rect = placement.Normal;
        return new(rect.Left, rect.Top, rect.Right, rect.Bottom,
            placement.Show == 3 || (placement.Flags & 2) != 0);
    }

    public void Restore(Window window)
    {
        if (Right <= Left || Bottom <= Top) return;
        var saved = Rectangle.FromLTRB(Left, Top, Right, Bottom);
        var screen = Forms.Screen.FromRectangle(saved);
        var width = Math.Min(saved.Width, screen.WorkingArea.Width);
        var height = Math.Min(saved.Height, screen.WorkingArea.Height);
        // WINDOWPLACEMENT uses workspace coordinates, translated by the monitor's taskbar offset.
        var left = Math.Clamp(Left, screen.Bounds.Left, screen.Bounds.Left + screen.WorkingArea.Width - width);
        var top = Math.Clamp(Top, screen.Bounds.Top, screen.Bounds.Top + screen.WorkingArea.Height - height);
        var placement = new Placement
        {
            Length = Marshal.SizeOf<Placement>(), Show = Maximized ? 3 : 1,
            Normal = new NativeRect { Left = left, Top = top, Right = left + width, Bottom = top + height },
        };
        SetWindowPlacement(new WindowInteropHelper(window).Handle, in placement);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct Placement
    {
        public int Length, Flags, Show;
        public int MinX, MinY, MaxX, MaxY;
        public NativeRect Normal;
    }

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetWindowPlacement(IntPtr window, ref Placement placement);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPlacement(IntPtr window, in Placement placement);
}
