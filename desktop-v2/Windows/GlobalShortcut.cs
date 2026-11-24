using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Windows.Input;
using System.Windows.Interop;

namespace desktop_v2.Windows;

internal sealed class GlobalShortcut : IDisposable
{
    private const int HotKeyMessage = 0x0312;
    private const uint NoRepeat = 0x4000;
    private readonly HwndSource source = new(new HwndSourceParameters("Life shortcut") { ParentWindow = new IntPtr(-3) });
    private int? activeId;
    private int nextId;
    private (uint Modifiers, uint Key) active;

    public GlobalShortcut(Action open)
    {
        source.AddHook((IntPtr _, int message, IntPtr id, IntPtr _, ref bool handled) =>
        {
            if (message == HotKeyMessage && activeId == id.ToInt32())
            {
                handled = true;
                open();
            }
            return IntPtr.Zero;
        });
    }

    public void Register(string value)
    {
        var candidate = Parse(value);
        if (activeId is not null && candidate == active)
            return;

        var newId = nextId == 1 ? 2 : 1;
        if (!RegisterHotKey(source.Handle, newId, candidate.Modifiers | NoRepeat, candidate.Key))
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Windows энэ товчны хослолыг бүртгэж чадсангүй. Өөр апп ашиглаж байж магадгүй.");
        Disable();
        nextId = newId;
        activeId = newId;
        active = candidate;
    }

    public void Disable()
    {
        if (activeId is { } id)
            UnregisterHotKey(source.Handle, id);
        activeId = null;
    }

    private static (uint Modifiers, uint Key) Parse(string value)
    {
        var parts = value.Split('+', StringSplitOptions.TrimEntries);
        uint modifiers = 0;
        foreach (var part in parts.SkipLast(1))
        {
            var flag = part.ToUpperInvariant() switch
            {
                "CTRL" or "CONTROL" => 2u,
                "ALT" => 1u,
                "SHIFT" => 4u,
                "WIN" or "WINDOWS" or "SUPER" => 8u,
                _ => 0u,
            };
            if (flag == 0 || (modifiers & flag) != 0)
                throw new ArgumentException("F16 эсвэл Ctrl+Shift+L зэрэг товч буюу товчны хослол оруулна уу.");
            modifiers |= flag;
        }

        var name = parts[^1];
        if (name.Length == 4 && name.StartsWith("Key", StringComparison.OrdinalIgnoreCase) && char.IsAsciiLetter(name[^1]))
            name = name[^1..];
        if (name.Length == 6 && name.StartsWith("Digit", StringComparison.OrdinalIgnoreCase) && char.IsAsciiDigit(name[^1]))
            name = name[^1..];
        if (name.Length == 1 && char.IsAsciiDigit(name[0]))
            name = "D" + name;
        name = name.ToUpperInvariant() switch
        {
            "ESC" => "Escape", "PGUP" => "PageUp", "PGDN" => "PageDown", "DEL" => "Delete",
            "ARROWUP" => "Up", "ARROWDOWN" => "Down", "ARROWLEFT" => "Left", "ARROWRIGHT" => "Right",
            "NUMPADADD" => "Add", "NUMPADSUBTRACT" => "Subtract", "NUMPADMULTIPLY" => "Multiply",
            "NUMPADDIVIDE" => "Divide", "NUMPADDECIMAL" => "Decimal", "NUMPADENTER" => "Enter",
            "," or "COMMA" => "OemComma", "." or "PERIOD" => "OemPeriod", "-" or "MINUS" => "OemMinus",
            "=" or "PLUS" or "EQUAL" => "OemPlus", "/" or "SLASH" => "OemQuestion", "\\" or "BACKSLASH" => "OemPipe",
            "[" or "BRACKETLEFT" => "OemOpenBrackets", "]" or "BRACKETRIGHT" => "OemCloseBrackets",
            ";" or "SEMICOLON" => "OemSemicolon", "'" or "QUOTE" => "OemQuotes", "`" or "BACKQUOTE" => "OemTilde",
            _ => name,
        };
        if (!Enum.TryParse<Key>(name, ignoreCase: true, out var key) || name.Length == 0
            || char.IsAsciiDigit(name[0]) || !Enum.IsDefined(key)
            || key is Key.None or Key.LeftAlt or Key.RightAlt or Key.LeftCtrl or Key.RightCtrl
                or Key.LeftShift or Key.RightShift or Key.LWin or Key.RWin or Key.System)
            throw new ArgumentException("F16 эсвэл Ctrl+Shift+L зэрэг товч буюу товчны хослол оруулна уу.");
        var virtualKey = KeyInterop.VirtualKeyFromKey(key);
        if (virtualKey == 0)
            throw new ArgumentException("Windows энэ товчийг системийн товчны хослол болгон ашиглах боломжгүй.");
        return (modifiers, (uint)virtualKey);
    }

    public void Dispose()
    {
        Disable();
        source.Dispose();
    }

    [DllImport("User32.dll", SetLastError = true)]
    private static extern bool RegisterHotKey(IntPtr handle, int id, uint modifiers, uint key);
    [DllImport("User32.dll", SetLastError = true)]
    private static extern bool UnregisterHotKey(IntPtr handle, int id);
}
