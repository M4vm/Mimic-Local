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
        public LocalServerManager LocalServer { get; private set; }
        public event System.Action OnConnectedDevicesChanged;
        public System.Collections.Generic.Dictionary<string, string> ConnectedDevices
        {
            get { lock (connectedDevices) return new System.Collections.Generic.Dictionary<string, string>(connectedDevices); }
        }
        public string LeagueStatus => manager == null ? "Searching for League of Legends..." : manager.LeagueStatus;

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
                    new MenuItem("Settings", (sender, ev) =>
                    {
                        new AboutWindow().Show();
                    }),
                    new MenuItem("Quit", (a, b) => Shutdown())
                })
            };

            icon.Click += (a, b) =>
            {
                // Only open about if left mouse is used (otherwise right clicking opens both context menu and about).
                if (b is MouseEventArgs args && args.Button == MouseButtons.Left)
                    new AboutWindow().Show();
            };

            icon.BalloonTipClicked += (a, b) =>
            {
                new AboutWindow().Show();
            };

            LocalServer = new LocalServerManager();
            LocalServer.OnStatusChanged += HandleLocalServerStatusChanged;
            LocalServer.Start();
            manager = new ConnectionManager(this);
            manager.OnLeagueStatusChanged += HandleLeagueStatusChanged;
            manager.OnDeviceChanged += HandleDeviceChanged;
            leagueStatusMenuItem.Text = "League: " + manager.LeagueStatus;
            Persistence.OnHubCodeChanged += UpdateCodeMenuItemText;
            UpdateCodeMenuItemText();

            // Unless we automatically launched at startup, display a bubble with info.
            if (!Persistence.LaunchesAtStartup())
            {
                ShowNotification("Mimic Local is starting. Click this notification or the tray icon for server status and phone connection details.");
            }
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
