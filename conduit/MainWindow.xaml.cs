using QRCoder;
using System;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace Conduit
{
    /// <summary>
    /// The main Mimic window: logo, running indicator, pairing QR code and start/stop.
    /// Everything else lives in the debug window.
    /// </summary>
    public partial class MainWindow : Window
    {
        private readonly DispatcherTimer refreshTimer;
        private string renderedQr;

        private static App CurrentApp => (App)Application.Current;

        public MainWindow()
        {
            InitializeComponent();
            WindowHelper.UseRoundedCorners(this);
            LogoImage.Source = LoadLogo();
            VersionText.Text = "Version " + Program.VERSION;

            // The app renews pairing tokens itself; this timer only keeps placeholder text current
            // (e.g. "Waiting for League" disappears once a code exists).
            refreshTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
            refreshTimer.Tick += (sender, args) => Render();
            refreshTimer.Start();

            CurrentApp.LocalServer.OnStatusChanged += HandleServerStatusChanged;
            CurrentApp.Pairing.Changed += HandleChanged;
            Persistence.OnHubCodeChanged += HandleServerStatusChanged;

            Render();
            CurrentApp.RefreshPairing();
            UpdateCloseButton();
            CloseButton.ToolTipOpening += (sender, args) => UpdateCloseButton();
        }

        internal static ImageSource LoadLogo()
        {
            using (var icon = new System.Drawing.Icon(Properties.Resources.mimic, 64, 64))
                return Imaging.CreateBitmapSourceFromHIcon(icon.Handle, Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
        }

        private void HandleChanged()
        {
            if (!Dispatcher.CheckAccess()) { Dispatcher.BeginInvoke(new Action(HandleChanged)); return; }
            Render();
        }

        private void HandleServerStatusChanged()
        {
            if (!Dispatcher.CheckAccess()) { Dispatcher.BeginInvoke(new Action(HandleServerStatusChanged)); return; }
            Render();
            CurrentApp.RefreshPairing();
        }

        /** Updates the indicator, buttons and QR code from the current state. Does no network work. */
        private void Render()
        {
            var server = CurrentApp.LocalServer;
            var status = server.Status;
            var running = status == "Running";
            var starting = status == "Starting";

            StatusText.Text = running ? "Running" : starting ? "Starting" : "Not running";
            StatusDot.Fill = (Brush)FindResource(running ? "GreenBrush" : starting ? "AmberBrush" : "RedBrush");
            StartServerButton.IsEnabled = !running && !starting;
            StopServerButton.IsEnabled = running || starting;
            // Gold marks the one button you can press right now; the other stays a quiet surface.
            StartServerButton.Style = (Style)FindResource(StartServerButton.IsEnabled ? "PrimaryButton" : "SecondaryButton");
            StopServerButton.Style = (Style)FindResource(StopServerButton.IsEnabled ? "PrimaryButton" : "SecondaryButton");

            var details = running ? CurrentApp.Pairing.Current : null;
            if (details != null && details.Url != null)
            {
                ShowQr(details.Url);
                return;
            }

            renderedQr = null;
            ConnectionQR.Source = null;
            if (starting)
                ShowPlaceholder("", "Starting", "This takes a few seconds");
            else if (!running && !server.IsStoppedByUser)
                ShowPlaceholder("", "Couldn't start the server", "Retrying automatically, Debug has the details");
            else if (!running)
                ShowPlaceholder("", "Server is stopped", "Press Start to run Mimic");
            else if (String.IsNullOrEmpty(Persistence.GetHubCode()))
                ShowPlaceholder("", "Waiting for League", "Open League of Legends to get your QR code");
            else if (details != null)
                ShowPlaceholder("", "No network connection", "Connect this PC to Wi-Fi or Ethernet");
            else if (CurrentApp.Pairing.LastError != null)
                ShowPlaceholder("", "Couldn't create a QR code", "Retrying automatically, Debug has the details");
            else
                ShowPlaceholder("", "Preparing the QR code", "");
        }

        private void ShowQr(string url)
        {
            if (url != renderedQr)
            {
                using (var generator = new QRCodeGenerator())
                {
                    var data = generator.CreateQrCode(url, QRCodeGenerator.ECCLevel.Q);
                    ConnectionQR.Source = new XamlQRCode(data).GetGraphic(20);
                }
                renderedQr = url;
            }

            QrFrame.Background = Brushes.White;
            QrFrame.BorderBrush = Brushes.White;
            ConnectionQR.Visibility = Visibility.Visible;
            Placeholder.Visibility = Visibility.Collapsed;
            QrCaption.Visibility = Visibility.Visible;
        }

        private void ShowPlaceholder(string glyph, string title, string text)
        {
            QrFrame.Background = (Brush)FindResource("SurfaceBrush");
            QrFrame.BorderBrush = (Brush)FindResource("LineBrush");
            ConnectionQR.Visibility = Visibility.Collapsed;
            Placeholder.Visibility = Visibility.Visible;
            QrCaption.Visibility = Visibility.Hidden;
            PlaceholderGlyph.Text = glyph;
            PlaceholderTitle.Text = title;
            PlaceholderText.Text = text;
            PlaceholderText.Visibility = String.IsNullOrEmpty(text) ? Visibility.Collapsed : Visibility.Visible;
        }

        private void StartServer(object sender, RoutedEventArgs e)
        {
            StartServerButton.IsEnabled = false;
            // Starting checks for stale services through WMI; keep that off the UI thread.
            Task.Run(() => CurrentApp.LocalServer.StartServer());
        }

        private void StopServer(object sender, RoutedEventArgs e)
        {
            StopServerButton.IsEnabled = false;
            // Stopping waits for the Node process to exit.
            Task.Run(() => CurrentApp.LocalServer.StopServer());
        }

        private void OpenDebug(object sender, RoutedEventArgs e)
        {
            CurrentApp.ShowDebugWindow();
        }

        private void Minimize(object sender, RoutedEventArgs e)
        {
            WindowState = WindowState.Minimized;
        }

        /**
         * The close button exits Mimic entirely (stops the local server and leaves the tray), unless
         * "close to tray" is on in the debug window; then it only closes this window.
         */
        private void Quit(object sender, RoutedEventArgs e)
        {
            if (Persistence.ClosesToTray())
            {
                Close();
                CurrentApp.NotifyRunningInTray();
                return;
            }

            Application.Current.Shutdown();
        }

        /** Keeps the close button's label in line with what it does. */
        private void UpdateCloseButton()
        {
            var label = Persistence.ClosesToTray() ? "Close to tray" : "Quit Mimic";
            CloseButton.ToolTip = label;
            System.Windows.Automation.AutomationProperties.SetName(CloseButton, label);
        }

        private void Window_Closing(object sender, System.ComponentModel.CancelEventArgs e)
        {
            refreshTimer.Stop();
            CurrentApp.LocalServer.OnStatusChanged -= HandleServerStatusChanged;
            CurrentApp.Pairing.Changed -= HandleChanged;
            Persistence.OnHubCodeChanged -= HandleServerStatusChanged;
        }
    }
}
