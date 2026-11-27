using QRCoder;
using System;
using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media.Imaging;
using System.Net;
using System.Net.Sockets;
using System.Linq;
using System.Windows.Threading;

namespace Conduit
{
    /// <summary>
    /// Interaction logic for AboutWindow.xaml
    /// </summary>
    public partial class AboutWindow : Window
    {
        private readonly DispatcherTimer refreshTimer;
        private string renderedQr;

        public AboutWindow()
        {
            InitializeComponent();
            Logo.Source = Imaging.CreateBitmapSourceFromHIcon(Properties.Resources.mimic.Handle, Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
            StartOnStartupCheckbox.IsChecked = Persistence.LaunchesAtStartup();

            AboutTitle.Content = "Mimic Conduit v" + Program.VERSION;

            refreshTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
            refreshTimer.Tick += (sender, args) => RefreshServerDetails();
            refreshTimer.Start();
            RefreshServerDetails();
            Persistence.OnHubCodeChanged += RenderCode;
            ((App)Application.Current).LocalServer.OnStatusChanged += RefreshServerDetails;
        }

        /**
         * Renders the current local pairing code and LAN QR address.
         */
        private void RenderCode()
        {
            Dispatcher.Invoke(() =>
            {
                var code = Persistence.GetHubCode();
                var localServer = ((App)Application.Current).LocalServer;
                var address = localServer.GetLanAddresses().FirstOrDefault();
                if (String.IsNullOrEmpty(address) || localServer.Status != "Running")
                {
                    ConnectionQR.Visibility = Visibility.Hidden;
                    return;
                }
                var qrValue = "http://" + address + ":" + localServer.Port + "/"
                    + (String.IsNullOrEmpty(code) ? "" : "?code=" + Uri.EscapeDataString(code));
                if (qrValue == renderedQr && ConnectionQR.Visibility == Visibility.Visible) return;
                QRCodeGenerator qrGenerator = new QRCodeGenerator();
                QRCodeData qrCodeData = qrGenerator.CreateQrCode(qrValue, QRCodeGenerator.ECCLevel.Q);
                XamlQRCode qrCode = new XamlQRCode(qrCodeData);

                ConnectionQR.Source = qrCode.GetGraphic(20);
                ConnectionQR.Visibility = Visibility.Visible;
                renderedQr = qrValue;

                CodeLabel.Content = code ?? "";
                CodeLabel.Visibility = String.IsNullOrEmpty(code) ? Visibility.Hidden : Visibility.Visible;

                ConnectionSteps.Visibility = Visibility.Visible;
                NoCodeText.Visibility = Visibility.Hidden;
            });
        }

        private void RefreshServerDetails()
        {
            if (!Dispatcher.CheckAccess())
            {
                Dispatcher.BeginInvoke(new Action(RefreshServerDetails));
                return;
            }

            var localServer = ((App)Application.Current).LocalServer;
            var app = (App)Application.Current;
            ServerStatusLabel.Text = "Server status: " + localServer.Status;
            LeagueStatusLabel.Text = "League: " + app.LeagueStatus;
            var addresses = localServer.GetLanAddresses();
            if (localServer.Status == "Running" && addresses.Length > 0)
            {
                ServerAddressLabel.Text = "Local: http://127.0.0.1:" + localServer.Port
                    + " | Discovery: http://" + localServer.MdnsHost + ":" + localServer.Port
                    + " | LAN: " + String.Join(", ", addresses.Select(address => "http://" + address + ":" + localServer.Port));
                RenderCode();
            }
            else if (localServer.Status == "Running")
            {
                ServerAddressLabel.Text = "LAN address unavailable; connect to a private network.";
                ConnectionQR.Visibility = Visibility.Hidden;
                renderedQr = null;
            }
            else
            {
                ServerAddressLabel.Text = localServer.Error ?? "Waiting for the local service to start...";
                ConnectionQR.Visibility = Visibility.Hidden;
                renderedQr = null;
            }
        }

        /**
         * Opens the project github link in the default browser.
         */
        public void OpenGithub(object sender, EventArgs args)
        {
            Process.Start("https://github.com/molenzwiebel/mimic");
        }

        /**
         * Opens the project discord in the default browser.
         */
        public void OpenDiscord(object sender, EventArgs args)
        {
            Process.Start("https://discord.gg/bfxdsRC");
        }

        /**
         * (Attempts to) uninstall sentinel.
         */
        public void Uninstall(object sender, EventArgs args)
        {
            MessageBoxResult result = MessageBox.Show("Are you sure you want to uninstall Mimic Conduit? All files will be deleted.", "Mimic Conduit", MessageBoxButton.YesNo);
            if (result == MessageBoxResult.No) return;

            // Step 1: Delete AppData.
            try { Directory.Delete(Persistence.DATA_DIRECTORY, true); } catch { /* ignored */ }

            // Step 2: Unlink launch-on-start if enabled.
            if (Persistence.LaunchesAtStartup()) Persistence.ToggleLaunchAtStartup();

            // Step 3: Delete Executable.
            Process.Start(new ProcessStartInfo
            {
                Arguments = "/C choice /C Y /N /D Y /T 3 & Del " + System.Reflection.Assembly.GetExecutingAssembly().Location,
                WindowStyle = ProcessWindowStyle.Hidden,
                CreateNoWindow = true,
                FileName = "cmd.exe"
            });

            // Step 4: Stop Program.
            Application.Current.Shutdown();
        }

        /**
         * Invoked when window closes, unregisters from persistence listeners.
         */
        private void Window_Closing(object sender, System.ComponentModel.CancelEventArgs e)
        {
            refreshTimer.Stop();
            Persistence.OnHubCodeChanged -= RenderCode;
            ((App)Application.Current).LocalServer.OnStatusChanged -= RefreshServerDetails;
        }

        private void HandleStartupChange(object sender, EventArgs e)
        {
            Persistence.ToggleLaunchAtStartup();
        }
    }
}
