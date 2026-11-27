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
        private string pairingCode;
        private string pairingToken;
        private DateTime pairingTokenExpires;
        private bool pairingRequestPending;

        public AboutWindow()
        {
            InitializeComponent();
            Logo.Source = Imaging.CreateBitmapSourceFromHIcon(Properties.Resources.mimic.Handle, Int32Rect.Empty, BitmapSizeOptions.FromEmptyOptions());
            StartOnStartupCheckbox.IsChecked = Persistence.LaunchesAtStartup();

            AboutTitle.Content = "Mimic Local v" + Program.VERSION;

            refreshTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
            refreshTimer.Tick += (sender, args) => RefreshServerDetails();
            refreshTimer.Start();
            RefreshServerDetails();
            Persistence.OnHubCodeChanged += RenderCode;
            ((App)Application.Current).LocalServer.OnStatusChanged += RefreshServerDetails;
            ((App)Application.Current).OnConnectedDevicesChanged += RenderConnectedDevices;
            RenderConnectedDevices();
        }

        private void RenderConnectedDevices()
        {
            if (!Dispatcher.CheckAccess()) { Dispatcher.BeginInvoke(new Action(RenderConnectedDevices)); return; }
            ConnectedDevicesPanel.Children.Clear();
            var app = (App)Application.Current;
            var devices = app.ConnectedDevices;
            DevicesCountLabel.Content = "CONNECTED DEVICES (" + devices.Count + ")";
            if (devices.Count == 0)
            {
                ConnectedDevicesPanel.Children.Add(new System.Windows.Controls.TextBlock { Text = "No phones are connected.", Margin = new Thickness(4) });
                return;
            }
            foreach (var device in devices)
            {
                var row = new System.Windows.Controls.DockPanel { Margin = new Thickness(2) };
                var disconnect = new System.Windows.Controls.Button { Content = "Disconnect", Tag = device.Key, Width = 90, Margin = new Thickness(4, 0, 0, 0) };
                disconnect.Click += (sender, args) => app.DisconnectDevice((string)((System.Windows.Controls.Button)sender).Tag);
                System.Windows.Controls.DockPanel.SetDock(disconnect, System.Windows.Controls.Dock.Right);
                row.Children.Add(disconnect);
                row.Children.Add(new System.Windows.Controls.TextBlock { Text = device.Value, VerticalAlignment = VerticalAlignment.Center, TextTrimming = System.Windows.TextTrimming.CharacterEllipsis });
                ConnectedDevicesPanel.Children.Add(row);
            }
        }

        /**
         * Renders the current local pairing code and LAN QR address.
         */
        private async void RenderCode()
        {
            var code = Persistence.GetHubCode();
            var localServer = ((App)Application.Current).LocalServer;
            if (String.IsNullOrEmpty(code) || localServer.Status != "Running") return;
            if (pairingCode != code || pairingToken == null || pairingTokenExpires < DateTime.UtcNow.AddMinutes(2))
            {
                if (pairingRequestPending) return;
                pairingRequestPending = true;
                try
                {
                    pairingToken = await localServer.GetPairingTokenAsync(code);
                    pairingCode = code;
                    pairingTokenExpires = DateTime.UtcNow.AddMinutes(10);
                    renderedQr = null;
                }
                catch { return; }
                finally { pairingRequestPending = false; }
            }
            Dispatcher.Invoke(() =>
            {
                var address = localServer.GetLanAddresses().FirstOrDefault();
                if (String.IsNullOrEmpty(address)) { ConnectionQR.Visibility = Visibility.Hidden; return; }
                var qrValue = "http://" + address + ":" + localServer.Port + "/?code="
                    + Uri.EscapeDataString(code) + "&pair=" + Uri.EscapeDataString(pairingToken);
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
                PairingTokenLabel.Text = "Temporary pairing token (10 min): " + pairingToken;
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
            LeagueDetectedLabel.Text = "League client: " + (app.IsLeagueDetected ? "Detected" : "Not detected");
            LcuStatusLabel.Text = "LCU connection: " + (app.IsLcuConnected ? "Connected" : app.LeagueStatus);
            StartServerButton.IsEnabled = localServer.Status != "Running" && localServer.Status != "Starting";
            StopServerButton.IsEnabled = localServer.Status == "Running" || localServer.Status == "Starting";
            var addresses = localServer.GetLanAddresses();
            if (localServer.Status == "Running" && addresses.Length > 0)
            {
                ServerAddressLabel.Text = "Port: " + localServer.Port + " | Access URL: http://" + addresses[0] + ":" + localServer.Port
                    + "\nLocal: http://127.0.0.1:" + localServer.Port + " | Discovery: http://" + localServer.MdnsHost + ":" + localServer.Port
                    + (addresses.Length > 1 ? "\nOther LAN IPs: " + String.Join(", ", addresses.Skip(1)) : "");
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
                // Pairing tokens live in the Rift process. Discard the displayed token
                // while it is stopped so the next start requests a token from the new process.
                pairingToken = null;
                pairingCode = null;
                pairingTokenExpires = DateTime.MinValue;
                ServerAddressLabel.Text = localServer.Error ?? "Waiting for the local service to start...";
                ConnectionQR.Visibility = Visibility.Hidden;
                renderedQr = null;
            }
            UpdateTroubleshooting(localServer, app);
        }

        private void UpdateTroubleshooting(LocalServerManager server, App app)
        {
            if (server.Status != "Running")
                TroubleshootingLabel.Text = "The local web service is stopped. Use Start server. If it fails, build web/dist and rift/dist first, then confirm Node is installed or set MIMIC_NODE.\n" + (server.Error ?? "");
            else if (!app.IsLeagueDetected)
                TroubleshootingLabel.Text = "Start League of Legends and wait for its client to appear. If League is running as administrator, run Mimic at the same permission level so it can read the local lockfile.";
            else if (!app.IsLcuConnected)
                TroubleshootingLabel.Text = app.LeagueStatus + " Mimic will retry automatically. Keep the League client open while it reads its local connection details.";
            else if (app.ConnectedDevices.Count == 0)
                TroubleshootingLabel.Text = "Scan the current QR code from a phone on the same private Wi-Fi network, then approve the device here. If the page will not load, allow Mimic on the Windows Private network firewall profile and use the displayed LAN IP and port.";
            else
                TroubleshootingLabel.Text = "Server and League are connected. Phones on this LAN share the same League session; disconnect any device from the list above.";
        }

        private void StartServer(object sender, RoutedEventArgs e)
        {
            var localServer = ((App)Application.Current).LocalServer;
            localServer.StartServer();
            RefreshServerDetails();

            if (localServer.Status == "Stopped" && !String.IsNullOrWhiteSpace(localServer.Error))
            {
                MessageBox.Show(this, "The local service could not start:\n\n" + localServer.Error,
                    "Mimic Local", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }

        private void StopServer(object sender, RoutedEventArgs e)
        {
            ((App)Application.Current).LocalServer.StopServer();
            RefreshServerDetails();
        }

        /**
         * Opens the project github link in the default browser.
         */
        public void OpenGithub(object sender, EventArgs args)
        {
            Process.Start("https://github.com/M4vm/Mimic-Local");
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
            ((App)Application.Current).OnConnectedDevicesChanged -= RenderConnectedDevices;
        }

        private void HandleStartupChange(object sender, EventArgs e)
        {
            Persistence.ToggleLaunchAtStartup();
        }
    }
}
