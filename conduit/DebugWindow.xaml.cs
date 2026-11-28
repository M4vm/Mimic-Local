using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

namespace Conduit
{
    /// <summary>
    /// Detailed status, connection details, devices, troubleshooting, the log and app settings.
    /// </summary>
    public partial class DebugWindow : Window
    {
        private const int LogTailBytes = 96 * 1024;
        private const int LogTailLines = 500;

        private readonly DispatcherTimer refreshTimer;
        private long lastLogLength = -1;

        private static App CurrentApp => (App)Application.Current;

        public DebugWindow()
        {
            InitializeComponent();
            WindowHelper.UseRoundedCorners(this);
            WindowHelper.PadWhenMaximized(this, RootGrid);
            StartOnStartupCheckbox.IsChecked = Persistence.LaunchesAtStartup();
            CloseToTrayCheckbox.IsChecked = Persistence.ClosesToTray();
            VersionText.Text = "Mimic Local " + Program.VERSION;
            LogPathText.Text = DebugLogger.Global.FilePath;

            refreshTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            refreshTimer.Tick += (sender, args) => Render();
            refreshTimer.Start();

            CurrentApp.LocalServer.OnStatusChanged += HandleChanged;
            CurrentApp.Pairing.Changed += HandleChanged;
            CurrentApp.OnConnectedDevicesChanged += HandleChanged;

            Render();
        }

        private void HandleChanged()
        {
            if (!Dispatcher.CheckAccess()) { Dispatcher.BeginInvoke(new Action(HandleChanged)); return; }
            Render();
        }

        private void Render()
        {
            var app = CurrentApp;
            var server = app.LocalServer;
            var running = server.Status == "Running";

            // Status
            SetStatus(ServerDot, ServerValue, running ? "ok" : server.Status == "Starting" ? "wait" : "bad",
                running ? "Running on port " + server.Port
                    : server.Status == "Starting" ? "Starting…"
                    : server.IsStoppedByUser ? "Stopped" : "Stopped (retrying automatically)");
            SetStatus(LeagueDot, LeagueValue, app.IsLeagueDetected ? "ok" : "bad",
                app.LeagueStatus.TrimEnd('.'));
            SetStatus(LcuDot, LcuValue, app.IsLcuConnected ? "ok" : app.IsLeagueDetected ? "wait" : "bad",
                app.IsLcuConnected ? "Connected" : "Not connected");
            SetStatus(RelayDot, RelayValue, app.IsHubConnected ? "ok" : running && app.IsLcuConnected ? "wait" : "bad",
                app.IsHubConnected ? "Conduit is linked to the local service"
                    : "Not linked (starts once the server is running and League is connected)");
            SetText(ServiceErrorValue, String.IsNullOrWhiteSpace(server.Error) ? "None" : server.Error);

            // Connection
            var details = running ? app.Pairing.Current : null;
            var port = server.Port;
            SetText(PhoneUrlValue, details != null && details.Address != null ? "http://" + details.Address + ":" + port : "—");
            // Trimmed to one line in the window; Copy and the tooltip use the full link.
            var link = details != null && details.Url != null ? details.Url : "—";
            if (PairingLinkValue.Text != link) PairingLinkValue.Text = link;
            SetText(CodeValue, Persistence.GetHubCode() ?? "— (created once League connects)");
            if (details != null)
            {
                var left = details.ExpiresUtc - DateTime.UtcNow;
                SetText(TokenValue, left > TimeSpan.Zero
                    ? "Valid for " + (int)left.TotalMinutes + ":" + left.Seconds.ToString("00") + " (renewed automatically)"
                    : "Expired, renewing…");
            }
            else
            {
                SetText(TokenValue, app.Pairing.LastError != null ? "Unavailable: " + app.Pairing.LastError : "—");
            }
            SetText(LocalUrlValue, "http://127.0.0.1:" + port);
            SetText(MdnsValue, "http://" + server.MdnsHost + ":" + port);
            var others = details != null ? details.Addresses.Skip(1).ToArray() : server.GetLanAddresses().Skip(1).ToArray();
            SetText(OtherAddressesValue, others.Length > 0 ? String.Join(", ", others) : "None");

            RenderDevices();
            TroubleshootingText.Text = GetTroubleshooting(app, server);
            RestartServerButton.IsEnabled = server.Status != "Starting";
            RenderLog();
        }

        private void SetStatus(System.Windows.Shapes.Ellipse dot, TextBox value, string state, string text)
        {
            dot.Fill = (Brush)FindResource(state == "ok" ? "GreenBrush" : state == "wait" ? "AmberBrush" : "RedBrush");
            SetText(value, text);
        }

        /** Updates a value only when it changed, so a user's text selection is not reset every second. */
        private static void SetText(TextBox box, string text)
        {
            if (box.Text != text) box.Text = text;
        }

        private int renderedDeviceHash;

        private void RenderDevices()
        {
            var app = CurrentApp;
            var devices = app.ConnectedDevices;
            var approved = Persistence.GetApprovedDeviceCount();
            ApprovedDevicesText.Text = approved == 1 ? "1 approved device remembered on this PC"
                : approved + " approved devices remembered on this PC";

            var hash = String.Join("|", devices.Select(x => x.Key + "=" + x.Value)).GetHashCode();
            if (hash == renderedDeviceHash && ConnectedDevicesPanel.Children.Count > 0) return;
            renderedDeviceHash = hash;

            DevicesCount.Text = devices.Count.ToString();
            ConnectedDevicesPanel.Children.Clear();
            if (devices.Count == 0)
            {
                ConnectedDevicesPanel.Children.Add(new TextBlock
                {
                    Text = "No phones connected",
                    Style = (Style)FindResource("Body"),
                    Foreground = (Brush)FindResource("MutedBrush")
                });
                return;
            }

            foreach (var device in devices)
            {
                // Same dot column as the status rows; one row height for every phone.
                var row = new Grid { MinHeight = 36 };
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = (GridLength)FindResource("DotColumn") });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

                var dot = new System.Windows.Shapes.Ellipse { Style = (Style)FindResource("Dot"), Fill = (Brush)FindResource("GreenBrush"), Margin = new Thickness(0), VerticalAlignment = VerticalAlignment.Center };
                var name = new TextBlock
                {
                    Text = device.Value,
                    Style = (Style)FindResource("Body"),
                    VerticalAlignment = VerticalAlignment.Center,
                    TextWrapping = TextWrapping.NoWrap,
                    TextTrimming = TextTrimming.CharacterEllipsis
                };
                var disconnect = new Button { Content = "Disconnect", Tag = device.Key, Style = (Style)FindResource("SmallButton"), Margin = new Thickness(12, 0, 0, 0) };
                disconnect.Click += (sender, args) => app.DisconnectDevice((string)((Button)sender).Tag);
                Grid.SetColumn(name, 1);
                Grid.SetColumn(disconnect, 2);
                row.Children.Add(dot);
                row.Children.Add(name);
                row.Children.Add(disconnect);
                ConnectedDevicesPanel.Children.Add(row);
            }
        }

        private static string GetTroubleshooting(App app, LocalServerManager server)
        {
            if (server.Status == "Starting")
                return "The local web service is starting.";
            if (server.Status != "Running")
                return server.IsStoppedByUser
                    ? "The local web service is stopped. Press Start in the main window."
                    : "The local web service could not start and will retry every few seconds. Make sure web/dist and rift/dist are built and Node.js is installed (or set MIMIC_NODE). The last service error and the log below show the cause.";
            if (!app.IsLeagueDetected)
                return "Start League of Legends and wait for its client to appear. If League runs as administrator, run Mimic as administrator too so it can read League's connection details.";
            if (!app.IsLcuConnected)
                return app.LeagueStatus + " Mimic retries automatically; keep the League client open.";
            if (!app.IsHubConnected)
                return "League is connected but Conduit is not linked to the local service yet. It retries every few seconds; if this persists, press Restart server.";
            if (app.ConnectedDevices.Count == 0)
                return "Everything is ready. Scan the QR code in the main window from a phone on the same Wi-Fi network, then approve the phone on this PC. If the page will not load on the phone, allow Mimic (Node.js) through Windows Firewall on Private networks and check that the phone is not on a guest network.";
            return "Everything is connected. Every phone on this network controls the same League client; disconnect a phone above to remove it.";
        }

        private void RenderLog()
        {
            var path = DebugLogger.Global.FilePath;
            try
            {
                var length = new FileInfo(path).Length;
                if (length == lastLogLength) return;
                lastLogLength = length;

                // The logger keeps the file open for writing, so share access while reading its tail.
                string text;
                using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                {
                    var start = Math.Max(0, stream.Length - LogTailBytes);
                    stream.Seek(start, SeekOrigin.Begin);
                    using (var reader = new StreamReader(stream, Encoding.UTF8))
                        text = reader.ReadToEnd();
                }
                var lines = text.Replace("\r\n", "\n").Split('\n').Where(x => x.Length > 0).ToArray();
                var tail = lines.Skip(Math.Max(0, lines.Length - LogTailLines));
                LogBox.Text = String.Join(Environment.NewLine, tail);
                // Scroll after layout; on first render the box has no size yet and ScrollToEnd does nothing.
                if (FollowLogCheckbox.IsChecked == true)
                    Dispatcher.BeginInvoke(new Action(LogBox.ScrollToEnd), DispatcherPriority.Loaded);
            }
            catch (Exception ex)
            {
                LogBox.Text = "Could not read the log: " + ex.Message;
            }
        }

        private static void Copy(string text)
        {
            if (String.IsNullOrEmpty(text) || text.StartsWith("—")) return;
            // The clipboard can be briefly locked by another app.
            try { Clipboard.SetText(text); } catch { }
        }

        private void CopyPhoneUrl(object sender, RoutedEventArgs e) => Copy(PhoneUrlValue.Text);
        private void CopyPairingLink(object sender, RoutedEventArgs e) => Copy(PairingLinkValue.Text);
        private void CopyLog(object sender, RoutedEventArgs e) => Copy(LogBox.Text);

        private void Minimize(object sender, RoutedEventArgs e) => WindowState = WindowState.Minimized;

        private void CloseWindow(object sender, RoutedEventArgs e) => Close();

        private async void NewPairingToken(object sender, RoutedEventArgs e)
        {
            try { await CurrentApp.Pairing.RefreshAsync(force: true); }
            catch (Exception ex) { DebugLogger.Global.WriteError("Pairing refresh failed: " + ex.Message); }
            Render();
        }

        private void ForgetDevices(object sender, RoutedEventArgs e)
        {
            var result = MessageBox.Show(this,
                "Forget all approved devices? Each phone will need to be approved again on this PC the next time it connects. Phones that are connected now stay connected.",
                "Mimic Local", MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (result != MessageBoxResult.Yes) return;
            try { Persistence.ForgetApprovedDevices(); }
            catch (Exception ex) { MessageBox.Show(this, "Could not forget devices: " + ex.Message, "Mimic Local"); }
            Render();
        }

        private void RestartServer(object sender, RoutedEventArgs e)
        {
            RestartServerButton.IsEnabled = false;
            Task.Run(() =>
            {
                CurrentApp.LocalServer.StopServer();
                CurrentApp.LocalServer.StartServer();
            });
        }

        private void OpenDataFolder(object sender, RoutedEventArgs e)
        {
            try { Process.Start("explorer.exe", "\"" + Persistence.DATA_DIRECTORY + "\""); } catch { }
        }

        private void OpenGithub(object sender, RoutedEventArgs e)
        {
            try { Process.Start("https://github.com/M4vm/Mimic-Local"); } catch { }
        }

        private void HandleCloseToTrayChange(object sender, RoutedEventArgs e)
        {
            try { Persistence.SetClosesToTray(CloseToTrayCheckbox.IsChecked == true); }
            catch (Exception ex) { DebugLogger.Global.WriteError("Could not save the tray setting: " + ex.Message); }
            CloseToTrayCheckbox.IsChecked = Persistence.ClosesToTray();
        }

        private void HandleStartupChange(object sender, RoutedEventArgs e)
        {
            Persistence.ToggleLaunchAtStartup();
            StartOnStartupCheckbox.IsChecked = Persistence.LaunchesAtStartup();
        }

        /** Removes Conduit's data, startup entry and executable, then exits. */
        private void Uninstall(object sender, RoutedEventArgs e)
        {
            var result = MessageBox.Show(this, "Are you sure you want to uninstall Mimic Conduit? All of its files will be deleted.",
                "Mimic Local", MessageBoxButton.YesNo, MessageBoxImage.Warning);
            if (result != MessageBoxResult.Yes) return;

            try { Directory.Delete(Persistence.DATA_DIRECTORY, true); } catch { /* ignored */ }
            if (Persistence.LaunchesAtStartup()) Persistence.ToggleLaunchAtStartup();
            Process.Start(new ProcessStartInfo
            {
                Arguments = "/C choice /C Y /N /D Y /T 3 & Del \"" + System.Reflection.Assembly.GetExecutingAssembly().Location + "\"",
                WindowStyle = ProcessWindowStyle.Hidden,
                CreateNoWindow = true,
                FileName = "cmd.exe"
            });
            Application.Current.Shutdown();
        }

        private void Window_Closing(object sender, System.ComponentModel.CancelEventArgs e)
        {
            refreshTimer.Stop();
            CurrentApp.LocalServer.OnStatusChanged -= HandleChanged;
            CurrentApp.Pairing.Changed -= HandleChanged;
            CurrentApp.OnConnectedDevicesChanged -= HandleChanged;
        }
    }
}
