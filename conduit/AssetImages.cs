using System;
using System.Collections.Concurrent;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

namespace Conduit
{
    /**
     * Turns League images into the data URLs sent to phones. Phones decrypt every message in plain
     * JavaScript, so fewer bytes means faster images: PNGs without transparency (like champion icons)
     * are sent as JPEGs, which are about four times smaller and look the same at phone size.
     */
    static class AssetImages
    {
        private const long JpegQuality = 88;

        // Finished data URLs by asset path, shared by every phone.
        private static readonly ConcurrentDictionary<string, string> DataUrls = new ConcurrentDictionary<string, string>();

        public static string ToDataUrl(string path, byte[] bytes)
        {
            return DataUrls.GetOrAdd(path, _ => Create(path, bytes));
        }

        private static string Create(string path, byte[] bytes)
        {
            if (path.EndsWith(".png", StringComparison.OrdinalIgnoreCase))
            {
                var jpeg = TryOpaquePngToJpeg(bytes);
                if (jpeg != null && jpeg.Length < bytes.Length) return "data:image/jpeg;base64," + Convert.ToBase64String(jpeg);
            }

            var mime = path.EndsWith(".png", StringComparison.OrdinalIgnoreCase) ? "image/png"
                : path.EndsWith(".webp", StringComparison.OrdinalIgnoreCase) ? "image/webp" : "image/jpeg";
            return "data:" + mime + ";base64," + Convert.ToBase64String(bytes);
        }

        /** @returns the PNG as a JPEG, or null if it has transparent pixels or cannot be read. */
        private static byte[] TryOpaquePngToJpeg(byte[] png)
        {
            try
            {
                using (var input = new MemoryStream(png))
                using (var source = new Bitmap(input))
                using (var image = new Bitmap(source.Width, source.Height, PixelFormat.Format32bppArgb))
                {
                    using (var g = Graphics.FromImage(image)) g.DrawImage(source, 0, 0, source.Width, source.Height);
                    if (HasTransparency(image)) return null;

                    var encoder = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
                    using (var parameters = new EncoderParameters(1))
                    using (var output = new MemoryStream())
                    {
                        parameters.Param[0] = new EncoderParameter(Encoder.Quality, JpegQuality);
                        image.Save(output, encoder, parameters);
                        return output.ToArray();
                    }
                }
            }
            catch
            {
                return null;
            }
        }

        private static bool HasTransparency(Bitmap image)
        {
            var data = image.LockBits(new Rectangle(0, 0, image.Width, image.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
            try
            {
                var pixels = new byte[data.Stride * data.Height];
                Marshal.Copy(data.Scan0, pixels, 0, pixels.Length);
                for (var y = 0; y < data.Height; y++)
                {
                    var row = y * data.Stride;
                    for (var x = 0; x < data.Width; x++)
                    {
                        if (pixels[row + x * 4 + 3] != 255) return true;
                    }
                }
                return false;
            }
            finally
            {
                image.UnlockBits(data);
            }
        }
    }
}
