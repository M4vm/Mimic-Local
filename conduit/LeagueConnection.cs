using System;
using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Authentication;
using System.Text;
using System.Threading.Tasks;
using System.Threading;
using System.Collections.Concurrent;
using System.IO;
using System.Security.Cryptography;
using WebSocketSharp;

namespace Conduit
{
    /**
     * Class that manages a connection with the LCU. This will automatically connect to the League
     * client once it starts, and exposes a simple API for listening to requests, making requests
     * and lifetime events.
     */
    class LeagueConnection
    {
        private static HttpClient HTTP_CLIENT;

        private WebSocket socketConnection;
        private Tuple<Process, string, string> processInfo;
        private volatile bool connected;
        private volatile bool stopping;
        private int monitorRunning;
        private Timer monitorTimer;
        private string status = "Searching for League of Legends...";
        private static readonly ConcurrentDictionary<string, byte[]> AssetCache = new ConcurrentDictionary<string, byte[]>();

        public event Action OnConnected;
        public event Action OnDisconnected;
        public event Action<OnWebsocketEventArgs> OnWebsocketEvent;
        public event Action<string> OnStatusChanged;

        /**
         * Returns if this connection is currently connected.
         */
        public bool IsConnected => connected;
        public string Status => status;

        /**
         * Creates a new LeagueConnection instance. This will immediately start trying
         * to connect to League.
         */
        public LeagueConnection()
        {
            try
            {
                HTTP_CLIENT = new HttpClient(new HttpClientHandler()
                {
                    SslProtocols = SslProtocols.Tls12 | SslProtocols.Tls11 | SslProtocols.Tls,
                    ServerCertificateCustomValidationCallback = (a, b, c, d) => true
                });
            }
            catch
            {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | SecurityProtocolType.Tls11 | SecurityProtocolType.Tls;

                HTTP_CLIENT = new HttpClient(new HttpClientHandler()
                {
                    ServerCertificateCustomValidationCallback = (a, b, c, d) => true
                });
            }

            SetStatus(LeagueUtils.DetectionStatus);
            monitorTimer = new Timer(_ => MonitorLeague(), null, 0, 2000);
        }

        /**
         * Clears all listeners for websocket events, to ensure that they can get garbage collected.
         */
        public void ClearAllListeners()
        {
            OnWebsocketEvent = null;
        }

        private void SetStatus(string value)
        {
            if (status == value) return;
            status = value;
            OnStatusChanged?.Invoke(value);
        }

        private void MonitorLeague()
        {
            if (stopping || Interlocked.Exchange(ref monitorRunning, 1) != 0) return;
            try
            {
                var discovered = LeagueUtils.GetLeagueStatus();
                if (connected)
                {
                    var sameClient = discovered != null
                        && processInfo != null
                        && discovered.Item1.Id == processInfo.Item1.Id
                        && discovered.Item2 == processInfo.Item2
                        && discovered.Item3 == processInfo.Item3;

                    if (!sameClient)
                    {
                        Disconnect(LeagueUtils.DetectionStatus);
                    }
                    else
                    {
                        discovered.Item1.Dispose();
                        SetStatus("Connected to the local League client.");
                        return;
                    }
                }

                if (discovered == null)
                {
                    SetStatus(LeagueUtils.DetectionStatus);
                    return;
                }

                if (stopping)
                {
                    discovered.Item1.Dispose();
                    return;
                }
                TryConnect(discovered);
            }
            catch (Exception ex)
            {
                SetStatus("Unable to inspect League; retrying automatically.");
                DebugLogger.Global.WriteError("League detection failed: " + ex.Message);
            }
            finally
            {
                Interlocked.Exchange(ref monitorRunning, 0);
            }
        }

        private void TryConnect(Tuple<Process, string, string> discovered)
        {
            WebSocket socket = null;
            try
            {
                if (stopping)
                {
                    discovered.Item1.Dispose();
                    return;
                }
                if (discovered.Item1.HasExited)
                {
                    discovered.Item1.Dispose();
                    SetStatus("League closed while Mimic was connecting; searching again.");
                    return;
                }

                // Keep the League credentials inside this backend process.
                var byteArray = Encoding.ASCII.GetBytes("riot:" + discovered.Item2);
                HTTP_CLIENT.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Basic", Convert.ToBase64String(byteArray));

                socket = new WebSocket("wss://127.0.0.1:" + discovered.Item3 + "/", "wamp");
                socket.SetCredentials("riot", discovered.Item2, true);
                socket.SslConfiguration.EnabledSslProtocols = SslProtocols.Tls12;
                socket.SslConfiguration.ServerCertificateValidationCallback = (a, b, c, d) => true;
                socket.OnMessage += HandleMessage;
                socket.OnClose += HandleDisconnect;
                socket.Connect();
                if (socket.ReadyState != WebSocketState.Open) throw new InvalidOperationException("The LCU WebSocket did not open.");
                socket.Send("[5,\"OnJsonApiEvent\"]");
                if (stopping)
                {
                    socket.Close();
                    discovered.Item1.Dispose();
                    return;
                }

                socketConnection = socket;
                processInfo = discovered;
                connected = true;
                SetStatus("Connected to the local League client.");
                OnConnected?.Invoke();
            }
            catch (Exception ex)
            {
                if (socket != null && socket.ReadyState == WebSocketState.Open) socket.Close();
                discovered.Item1.Dispose();
                processInfo = null;
                connected = false;
                SetStatus("League is running; waiting for its local API to accept a connection.");
                DebugLogger.Global.WriteError("Could not connect to the League local API: " + ex.Message);
            }
        }

        /**
         * Called when our websocket connection is closed. Responsible for updating internal state.
         */
        private void HandleDisconnect(object sender, CloseEventArgs args)
        {
            Disconnect("League local API disconnected; retrying automatically.");
        }

        private void Disconnect(string message)
        {
            var wasConnected = connected;
            connected = false;
            var socket = socketConnection;
            socketConnection = null;
            var oldProcess = processInfo;
            processInfo = null;
            if (socket != null && socket.ReadyState == WebSocketState.Open) socket.Close();
            if (oldProcess != null) oldProcess.Item1.Dispose();
            SetStatus(message);
            if (wasConnected) OnDisconnected?.Invoke();
        }

        public void Stop()
        {
            stopping = true;
            if (monitorTimer != null) monitorTimer.Dispose();
            Disconnect("Mimic stopped.");
            OnConnected = null;
            OnDisconnected = null;
            OnStatusChanged = null;
        }

        /**
         * Called when we receive a websocket message. Responsible for invoking event handlers.
         */
        private void HandleMessage(object sender, MessageEventArgs args)
        {
            // Abort if we get an invalid payload.
            if (!args.IsText) return;
            var payload = SimpleJson.DeserializeObject<JsonArray>(args.Data);

            // Abort if this is not a OnJsonApiEvent.
            if (payload.Count != 3) return;
            if ((long)payload[0] != 8 || !((string)payload[1]).Equals("OnJsonApiEvent")) return;

            // Invoke our listeners.
            var ev = (dynamic)payload[2];
            OnWebsocketEvent?.Invoke(new OnWebsocketEventArgs()
            {
                Path = ev["uri"],
                Type = ev["eventType"],
                Data = ev["eventType"] == "Delete" ? null : ev["data"]
            });
        }

        /**
         * Functionally similar to Get, but does not attempt to transform the
         * result into a JSON object. Instead, it returns the raw bytes.
         */
        public async Task<byte[]> GetAsset(string url)
        {
            if (!connected) throw new InvalidOperationException("Not connected to LCU");

            if (url == null || !url.StartsWith("/lol-game-data/assets/", StringComparison.Ordinal)
                || url.Contains("..") || url.Contains("\\") || url.Contains("?") || url.Contains("#")
                || !(url.EndsWith(".png", StringComparison.OrdinalIgnoreCase) || url.EndsWith(".jpg", StringComparison.OrdinalIgnoreCase)
                    || url.EndsWith(".jpeg", StringComparison.OrdinalIgnoreCase) || url.EndsWith(".webp", StringComparison.OrdinalIgnoreCase)))
                throw new ArgumentException("Unsupported local League asset path", "url");

            byte[] cached;
            if (AssetCache.TryGetValue(url, out cached)) return cached;

            var cacheDirectory = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Mimic", "AssetCache");
            var cacheFile = Path.Combine(cacheDirectory, CacheKey(url) + Path.GetExtension(url).ToLowerInvariant());
            try
            {
                if (File.Exists(cacheFile))
                {
                    cached = File.ReadAllBytes(cacheFile);
                    if (cached.Length > 0 && cached.Length <= 5 * 1024 * 1024)
                    {
                        AssetCache[url] = cached;
                        return cached;
                    }
                }
            }
            catch { /* A bad cache entry should not prevent fetching from the local client. */ }

            var res = await HTTP_CLIENT.GetAsync("https://127.0.0.1:" + processInfo.Item3 + url);
            if (!res.IsSuccessStatusCode) throw new HttpRequestException("League asset request failed: " + (int)res.StatusCode);
            cached = await res.Content.ReadAsByteArrayAsync();
            if (cached.Length == 0 || cached.Length > 5 * 1024 * 1024) throw new InvalidDataException("League asset size is invalid");

            AssetCache[url] = cached;
            try
            {
                Directory.CreateDirectory(cacheDirectory);
                File.WriteAllBytes(cacheFile, cached);
            }
            catch { /* Disk caching is best effort; the in-memory cache remains available. */ }
            return cached;
        }

        private static string CacheKey(string value)
        {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-", "").ToLowerInvariant();
        }

        /**
         * Performs a GET request on the specified URL.
         */
        public async Task<dynamic> Get(string url)
        {
            if (!connected) throw new InvalidOperationException("Not connected to LCU");

            var res = await HTTP_CLIENT.GetAsync("https://127.0.0.1:" + processInfo.Item3 + url);
            var stringContent = await res.Content.ReadAsStringAsync();

            if (res.StatusCode == System.Net.HttpStatusCode.NotFound) return null;
            return SimpleJson.DeserializeObject(stringContent);
        }

        /**
         * Observes the specified path. The specified handler gets invoked with the initial, current value.
         * After that, the handler will get invoked whenever the value at the specified URL changes.
         */
        public async void Observe(string url, Action<dynamic> handler)
        {
            // Listen to new websocket events and handle them if they're appropriate.
            OnWebsocketEvent += data =>
            {
                if (data.Path == url) handler(data.Data);
            };

            // If we are currently connected, initially populate.
            // Else, wait for the connect and then initially populate.
            if (connected)
            {
                // We are currently connected, handle it immediately.
                handler(await Get(url));
            }
            else
            {
                Action connectHandler = null;
                connectHandler = async () =>
                {
                    OnConnected -= connectHandler;
                    handler(await Get(url));
                };

                // Wait for the next connected event.
                OnConnected += connectHandler;
            }
        }

        /**
         * Performs a request with the specified method on the specified URL with the specified body.
         */
        public Task<HttpResponseMessage> Request(string method, string url, string body)
        {
            if (!connected) throw new InvalidOperationException("Not connected to LCU");

            return HTTP_CLIENT.SendAsync(new HttpRequestMessage(new HttpMethod(method), "https://127.0.0.1:" + processInfo.Item3 + url)
            {
                Content = body == null ? null : new StringContent(body, Encoding.UTF8, "application/json")
            });
        }
    }

    /**
     * Represents an OnJsonApiEvent sent by the websocket API.
     */
    public class OnWebsocketEventArgs : EventArgs
    {
        /**
         * The path that was modified.
         */
        public string Path { get; set; }

        /**
         * The type of the modification (Create/Update/Delete).
         */
        public string Type { get; set; }

        /**
         * The payload of the event. May be null.
         */
        public dynamic Data { get; set; }
    }
}
