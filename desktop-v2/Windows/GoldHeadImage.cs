using System.IO;
using System.Runtime.Versioning;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;

namespace desktop_v2.Windows;

internal static class GoldHeadImage
{
    [SupportedOSPlatform("windows10.0.19041")]
    public static async Task<string?> ReadAsync(string file)
    {
        using var stream = File.OpenRead(file);
        if (stream.Length is 0 or > 15 * 1024 * 1024) return null;
        using var source = stream.AsRandomAccessStream();
        var decoder = await BitmapDecoder.CreateAsync(source);
        var longest = Math.Max(decoder.PixelWidth, decoder.PixelHeight);
        if (longest == 0 || longest > OcrEngine.MaxImageDimension) return null;
        var engine = OcrEngine.TryCreateFromUserProfileLanguages();
        if (engine is null) return null;
        var scale = Math.Clamp(Math.Min(400u, OcrEngine.MaxImageDimension) / longest, 1u, 3u);
        using var image = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore,
            new BitmapTransform { ScaledWidth = decoder.PixelWidth * scale, ScaledHeight = decoder.PixelHeight * scale },
            ExifOrientationMode.RespectExifOrientation, ColorManagementMode.DoNotColorManage);
        var result = await engine.RecognizeAsync(image);
        return result.Lines.Count == 1 ? result.Lines[0].Text.Trim() : null;
    }
}
