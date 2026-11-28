using System.Windows.Forms;

namespace Conduit
{
    /// <summary>
    /// Interaction logic for App.xaml
    /// </summary>
    public partial class App : System.Windows.Application
    {
        private readonly System.Collections.Generic.Dictionary<string, string> connectedDevices = new System.Collections.Generic.Dictionary<string, string>();
        private NotifyIcon icon;
        private MenuItem codeMenuItem;
        private MenuItem serverStatusMenuItem;
        private MenuItem leagueStatusMenuItem;
        private ConnectionManager manager;
        private MainWindow mainWindow;
        private DebugWindow debugWindow;
        private System.Windows.Threading.DispatcherTimer pairingTimer;
        internal LocalServerManager LocalServer { get; private set; }
        internal PairingManager Pairing { get; private set; }
        public bool IsHubConnected => manager != null && manager.IsHubConnected;
        public event System.Action OnConnectedDevicesChanged;
        public System.Collections.Generic.Dictionary<string, string> ConnectedDevices
        {
            get { lock (connectedDevices) return new System.Collections.Generic.Dictionary<string, string>(connectedDevices); }
        }
        public string LeagueStatus => manager == null ? "Searching for League of Legends..." : manager.LeagueStatus;
        public bool IsLcuConnected => manager != null && manager.IsLeagueConnected;
        public bool IsLeagueDetected
        {
            get
            {
                var status = LeagueStatus;
                return status.IndexOf("detected", System.StringComparison.OrdinalIgnoreCase) >= 0
                    || status.StartsWith("League is running", System.StringComparison.OrdinalIgnoreCase)
                    || status.StartsWith("Connected to", System.StringComparison.OrdinalIgnoreCase);
            }
        }

        public App()
        {
            codeMenuItem = new MenuItem
            {
                Enabled = false
            };
            serverStatusMenuItem = new MenuItem { Enabled = false, Text = "Local server: starting" };
            leagueStatusMenuItem = new MenuItem { Enabled = false, Text = "League: searching" };

            icon = new NotifyIcon
            {
                Text = "Mimic Conduit",
                Icon = Conduit.Properties.Resources.mimic,
                Visible = true,
                ContextMenu = new ContextMenu(new []
                {
                    new MenuItem(Program.APP_NAME + " " + Program.VERSION)
                    {
                        Enabled = false
                    },
                    serverStatusMenuItem,
                    leagueStatusMenuItem,
                    codeMenuItem,
                    new MenuItem("Open Mimic", (sender, ev) => ShowManagementWindow()),
                    new MenuItem("Debug", (sender, ev) => ShowDebugWindow()),
                    new MenuItem("Quit", (a, b) => Shutdown())
                })
            };

            icon.Click += (a, b) =>
            {
                // Only open about if left mouse is used (otherwise right clicking opens both context menu and about).
                if (b is MouseEventArgs args && args.Button == MouseButtons.Left)
                    ShowManagementWindow();
            };

            icon.BalloonTipClicked += (a, b) =>
            {
                ShowManagementWindow();
            };

            LocalServer = new LocalServerManager();
            LocalServer.OnStatusChanged += HandleLocalServerStatusChanged;
            Pairing = new PairingManager(LocalServer);
            LocalServer.Start();
            manager = new ConnectionManager(this);
            manager.OnLeagueStatusChanged += HandleLeagueStatusChanged;
            manager.OnDeviceChanged += HandleDeviceChanged;
            leagueStatusMenuItem.Text = "League: " + manager.LeagueStatus;
            Persistence.OnHubCodeChanged += UpdateCodeMenuItemText;
            UpdateCodeMenuItemText();

        }

        protected override void OnStartup(System.Windows.StartupEventArgs e)
        {
            base.OnStartup(e);

            // Keep the pairing token (and so the QR code) valid; it is only renewed shortly before expiry.
            pairingTimer = new System.Windows.Threading.DispatcherTimer { Interval = System.TimeSpan.FromSeconds(5) };
            pairingTimer.Tick += (sender, args) => RefreshPairing();
            pairingTimer.Start();

            ShowManagementWindow();
        }

        public async void RefreshPairing()
        {
            try { await Pairing.RefreshAsync(); }
            catch (System.Exception ex) { DebugLogger.Global.WriteError("Pairing refresh failed: " + ex.Message); }
        }

        public void ShowManagementWindow()
        {
            if (mainWindow == null)
            {
                mainWindow = new MainWindow();
                mainWindow.Closed += (sender, args) => mainWindow = null;
            }
            if (!mainWindow.IsVisible) mainWindow.Show();
            if (mainWindow.WindowState == System.Windows.WindowState.Minimized) mainWindow.WindowState = System.Windows.WindowState.Normal;
            mainWindow.Activate();
        }

        private bool toldAboutTray;

        /** Tells the user once per session that Mimic is still running after its window was closed to the tray. */
        public void NotifyRunningInTray()
        {
            if (toldAboutTray) return;
            toldAboutTray = true;
            icon.ShowBalloonTip(4000, "Mimic is still running", "Phones stay connected. Open Mimic or quit it from the tray icon.", ToolTipIcon.Info);
        }

        public void ShowDebugWindow()
        {
            if (debugWindow == null)
            {
                debugWindow = new DebugWindow();
                debugWindow.Closed += (sender, args) => debugWindow = null;
            }
            if (!debugWindow.IsVisible) debugWindow.Show();
            if (debugWindow.WindowState == System.Windows.WindowState.Minimized) debugWindow.WindowState = System.Windows.WindowState.Normal;
            debugWindow.Activate();
        }

        private void HandleDeviceChanged(string peer, string name, bool connected)
        {
            lock (connectedDevices)
            {
                if (connected) connectedDevices[peer] = name;
                else connectedDevices.Remove(peer);
            }
            if (!Dispatcher.HasShutdownStarted && !Dispatcher.HasShutdownFinished)
                Dispatcher.BeginInvoke(new System.Action(() => OnConnectedDevicesChanged?.Invoke()));
        }

        public void DisconnectDevice(string peer) => manager?.DisconnectDevice(peer);

        /**
         * Updates the code menu item with the current code, if it has changed.
         */
        private void UpdateCodeMenuItemText()
        {
            var code = Persistence.GetHubCode();
            if (code == null)
            {
                codeMenuItem.Text = "Start League and the local Mimic service to generate a code!";
            }
            else
            {
                codeMenuItem.Text = "Access Code: " + code;
            }
        }

        private void HandleLocalServerStatusChanged()
        {
            if (Dispatcher.HasShutdownStarted || Dispatcher.HasShutdownFinished) return;
            Dispatcher.BeginInvoke(new System.Action(() =>
            {
                serverStatusMenuItem.Text = "Local server: " + LocalServer.Status + " (port " + LocalServer.Port + ")";
                UpdateCodeMenuItemText();
            }));
        }

        private void HandleLeagueStatusChanged(string status)
        {
            if (Dispatcher.HasShutdownStarted || Dispatcher.HasShutdownFinished) return;
            Dispatcher.BeginInvoke(new System.Action(() => leagueStatusMenuItem.Text = "League: " + status));
        }

        protected override void OnExit(System.Windows.ExitEventArgs e)
        {
            Persistence.OnHubCodeChanged -= UpdateCodeMenuItemText;
            if (pairingTimer != null) pairingTimer.Stop();
            if (manager != null) manager.Stop();
            if (LocalServer != null) LocalServer.Stop();
            icon.Visible = false;
            base.OnExit(e);
        }

        /**
         * Shows a simple notification with the specified text for 5 seconds.
         */
        public void ShowNotification(string text)
        {
            icon.BalloonTipTitle = "Mimic Conduit";
            icon.BalloonTipText = text;
            icon.ShowBalloonTip(5000);
        }
    }
}
