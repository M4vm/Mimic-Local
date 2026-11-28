using System;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Interop;

namespace Conduit
{
    /**
     * Helpers for the borderless windows (WindowChrome replaces the system title bar).
     */
    static class WindowHelper
    {
        private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
        private const int DWMWCP_ROUND = 2;

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        /**
         * Asks Windows 11 to round the window corners like normal windows. Windows 10 ignores it
         * and keeps square corners.
         */
        public static void UseRoundedCorners(Window window)
        {
            window.SourceInitialized += (sender, args) =>
            {
                try
                {
                    var preference = DWMWCP_ROUND;
                    DwmSetWindowAttribute(new WindowInteropHelper(window).Handle, DWMWA_WINDOW_CORNER_PREFERENCE, ref preference, sizeof(int));
                }
                catch { /* Older Windows without the attribute. */ }
            };
        }

        /**
         * A maximized borderless window extends past the screen edges by the resize border, so pad
         * the content by that amount while maximized.
         */
        public static void PadWhenMaximized(Window window, FrameworkElement root)
        {
            window.StateChanged += (sender, args) =>
            {
                var frame = SystemParameters.WindowResizeBorderThickness;
                root.Margin = window.WindowState == WindowState.Maximized
                    ? new Thickness(frame.Left + 4, frame.Top + 4, frame.Right + 4, frame.Bottom + 4)
                    : new Thickness(0);
            };
        }
    }
}
