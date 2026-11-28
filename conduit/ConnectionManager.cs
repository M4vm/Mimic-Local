using System;
using System.Threading;
using System.Threading.Tasks;
using System.Net.Http;
using WebSocketSharp;

namespace Conduit
{
    /**
     * Monitors the local League client and connects Conduit to the local Mimic service.
     */
    class ConnectionManager
    {
        private static readonly HttpClient httpClient = new HttpClient();

        private App app;
        private LeagueConnection league;
        private HubConnectionHandler hubConnectionHandler;
        private bool isNewLaunch = true;
        private bool stopping;
        private bool hasTriedImmediateReconnect = false; // after a DC, we first try to reconnect immediately. If that fails, do a 5s backoff

        private CancellationTokenSource reconnectCancellationTokenSource;

        public event Action<string> OnLeagueStatusChanged;
        public event Action<string, string, bool> OnDeviceChanged;
        public string LeagueStatus => league.Status;
        public bool IsLeagueConnected => league.IsConnected;
        public bool IsHubConnected => hubConnectionHandler != null && hubConnectionHandler.IsOpen;

        public ConnectionManager(App app)
        {
            this.app = app;
            this.league = new LeagueConnection();
            this.league.OnStatusChanged += status => OnLeagueStatusChanged?.Invoke(status);

            // Hook up league events.
            league.OnConnected += () =>
            {
                DebugLogger.Global.WriteMessage($"ConnectionManager is connected to League of Legends.");
                isNewLaunch = true;
                Connect();
            };
            league.OnDisconnected += () =>
            {
                DebugLogger.Global.WriteMessage($"ConnectionManager is disconnected from League of Legends.");
                Close();
            };
        }

        /**
         * Connects to the hub. Errors if there is already a hub connection.
         * Will cancel a pending reconnection if there is one. This method is
         * not guaranteed to connect on first try.
         */
        public async void Connect()
        {
            if (stopping) return;
            if (hubConnectionHandler != null) throw new Exception("Already connected.");
            if (!league.IsConnected) return;

            try
            {
                DebugLogger.Global.WriteMessage("Connecting to local Mimic service...");

                // Cancel pending reconnect if there is one.
                if (reconnectCancellationTokenSource != null)
                {
                    DebugLogger.Global.WriteMessage($"Canceling older local reconnect.");
                    reconnectCancellationTokenSource.Cancel();
                    reconnectCancellationTokenSource = null;
                }

                // Register locally on every connect. No account, JWT, or remote session is involved.
                // The service's database lives in its install folder while the code is kept in
                // %APPDATA%, so a new install (e.g. an unzipped release) would not know the code;
                // registering again with it lets the service keep it, or hands out a new one.
                {
                    var storedCode = (Persistence.GetHubCode() ?? "").Trim();
                    DebugLogger.Global.WriteMessage(storedCode.IsNullOrEmpty() ? "Requesting a local pairing code..." : "Registering with the local Mimic service...");
                    var payload = "{\"pubkey\":\"" + CryptoHelpers.ExportPublicKey() + "\""
                        + (storedCode.IsNullOrEmpty() ? "" : ",\"code\":\"" + storedCode.Trim() + "\"") + "}";
                    var request = new HttpRequestMessage(HttpMethod.Post, Program.HUB + "/register");
                    request.Headers.Add("X-Mimic-Control-Token", app.LocalServer.ControlToken);
                    request.Content = new System.Net.Http.StringContent(payload, System.Text.Encoding.UTF8, "application/json");
                    var responseBlob = await httpClient.SendAsync(request);
                    var response = SimpleJson.DeserializeObject<dynamic>(await responseBlob.Content.ReadAsStringAsync());
                    if (!response["ok"]) throw new Exception("Could not receive a local pairing code");

                    string code = response["code"];
                    if (code != storedCode)
                    {
                        Persistence.SetHubCode(code);
                        DebugLogger.Global.WriteMessage(storedCode.IsNullOrEmpty() ? "Received local pairing code." : "The local Mimic service assigned a new pairing code.");
                    }
                }

                if (stopping || !league.IsConnected) return;

                // Connect only to the local service. Failure queues a local retry.
                var handler = new HubConnectionHandler(league);
                hubConnectionHandler = handler;
                handler.OnClose += CloseAndReconnect;
                handler.OnDeviceChanged += (peer, name, connected) => OnDeviceChanged?.Invoke(peer, name, connected);

                // A failed connect raises OnClose, which already queued a reconnect.
                if (!handler.Connect()) return;
                DebugLogger.Global.WriteMessage("Connected to local Mimic service.");

                // We assume to be connected.
                if (isNewLaunch)
                {
                    DebugLogger.Global.WriteMessage($"Creating New Launch popup.");
                    app.ShowNotification("Connected to League. Click here for instructions on how to control your League client from your phone.");
                    isNewLaunch = false;
                }

                hasTriedImmediateReconnect = false;
            }
            catch (Exception e)
            {
                DebugLogger.Global.WriteError($"Connection to local Mimic failed: {e.ToString()}");
                // Something happened that we didn't anticipate for.
                // Just try again in a bit.
                CloseAndReconnect();
            }
        }

        /**
         * Closes all connections _without_ queueing a reconnect.
         */
        public void Close()
        {
            DebugLogger.Global.WriteMessage("Disconnecting from local Mimic service.");

            if (reconnectCancellationTokenSource != null)
            {
                reconnectCancellationTokenSource.Cancel();
                reconnectCancellationTokenSource = null;
            }

            // Already closed, don't error but just ignore.
            if (hubConnectionHandler == null) return;

            // Clear entries.
            hubConnectionHandler.Close();
            league.ClearAllListeners();

            hubConnectionHandler = null;
            reconnectCancellationTokenSource = null;
        }

        /**
         * Does the same as Close, but queues a reconnect in 5 seconds.
         */
        public async void CloseAndReconnect()
        {
            if (stopping) return;
            Close();

            try
            {
                reconnectCancellationTokenSource = new CancellationTokenSource();

                // If this is an immediate reconnect, 
                if (hasTriedImmediateReconnect)
                {
                    DebugLogger.Global.WriteWarning("Could not connect to local Mimic, retrying in 5 seconds...");
                    await Task.Delay(5000, reconnectCancellationTokenSource.Token);
                } else
                {
                    // Short delay instead of a synchronous retry: this runs inside the failed socket's
                    // close callback, and the local service may still be starting.
                    DebugLogger.Global.WriteWarning("Could not connect to local Mimic, retrying in 1 second...");
                    hasTriedImmediateReconnect = true;
                    await Task.Delay(1000, reconnectCancellationTokenSource.Token);
                }

                Connect();
            }
            catch (TaskCanceledException e)
            {
                DebugLogger.Global.WriteError($"Our reconnect to Rift got canceled, reason: {e.ToString()}");
                // Delay got cancelled. Ignore error.
            }
        }

        public void Stop()
        {
            stopping = true;
            Close();
            league.Stop();
            OnLeagueStatusChanged = null;
        }

        public void DisconnectDevice(string peer) => hubConnectionHandler?.DisconnectPeer(peer);
    }
}
