using System.IO;
using System.ComponentModel;
using System.Globalization;
using System.Net.Http;
using System.Text.RegularExpressions;
using Life.Core;

namespace desktop_v2.ViewModels;

internal sealed class GoldHeadEditor(Func<GoldHeadChange, Task> save) : INotifyPropertyChanged
{
    private string input = "";
    private bool ready;
    private bool busy;
    private GoldHeadChange? pending;
    public GoldHeadReport? Report { get; private set; }
    public bool CanSave => ready && Report is not null && !busy;
    public bool CanUndo => CanSave && Report!.HasHistory;
    public string Message { get; private set; } = "";
    public string Input
    {
        get => input;
        set { input = value; Message = ""; Notify(); }
    }

    public event PropertyChangedEventHandler? PropertyChanged;
    private void Notify() => PropertyChanged?.Invoke(this, new(null));

    public void Update(GoldHeadReport? report, bool online)
    {
        if (Report == report && ready == online) return;
        Report = report;
        ready = online;
        Notify();
    }

    private static bool TryCount(string text, out int value)
    {
        value = 0;
        return Regex.IsMatch(text, @"^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$") &&
            int.TryParse(text.Replace(",", ""), NumberStyles.None, CultureInfo.InvariantCulture, out value);
    }

    public async Task ReadImageAsync(Func<Task<string?>> read)
    {
        if (!CanSave) return;
        var draft = Input;
        busy = true;
        Message = "Зураг уншиж байна…";
        Notify();
        try
        {
            var text = await read();
            if (Input != draft) return;
            if (text is not null && TryCount(text, out var total))
            {
                input = total.ToString(CultureInfo.InvariantCulture);
                Message = "Танигдсан тоог шалгаад хадгална уу.";
            }
            else Message = "Тоо танигдсангүй. Зөвхөн тоог нь тайрч оруулах эсвэл гараар бичнэ үү.";
        }
        catch (Exception error) when (error is not OutOfMemoryException)
        {
            Message = "Зургийг уншиж чадсангүй. Нийт тоог гараар оруулна уу.";
        }
        finally { busy = false; Notify(); }
    }

    public async Task SubmitAsync(bool undo = false)
    {
        if (!CanSave || (undo && !CanUndo)) return;
        var draft = Input;
        int? total = null;
        if (!undo)
        {
            if (!TryCount(draft.Trim(), out var value))
            {
                Message = "0 эсвэл түүнээс их бүхэл тоо оруулна уу.";
                Notify();
                return;
            }
            total = value;
        }
        var expected = Report!.History.FirstOrDefault()?.Id;
        if (pending is null || pending.ExpectedId != expected || pending.Total != total)
            pending = new(Guid.NewGuid().ToString("N"), expected, total);
        busy = true;
        Message = "Хадгалж байна…";
        Notify();
        try
        {
            await save(pending);
            pending = null;
            if (!undo && draft == Input) input = "";
            Message = undo ? "Сүүлийн бүртгэлийг буцаалаа." : "Нөөцийг хадгаллаа.";
        }
        catch (Exception error) when (error is LifeApiException or HttpRequestException or OperationCanceledException or IOException)
        {
            Message = error is LifeApiException ? error.Message : "Холболтоо шалгаад дахин оролдоно уу.";
        }
        finally { busy = false; Notify(); }
    }
}
