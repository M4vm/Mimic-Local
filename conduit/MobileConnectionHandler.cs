using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Threading;
using WebSocketSharp;

namespace Conduit
{
    /**
     * Handles a mobile client relayed by the local service. Device identity is encrypted to Conduit's
     * public key; League credentials are never sent to this handler or the phone.
     */
    class MobileConnectionHandler
    {
        public delegate void SendMessageDelegate(string s);

        private LeagueConnection league;
        private Dictionary<string, Regex> observedPaths = new Dictionary<string, Regex>();

        private SendMessageDelegate Send;
        private SendMessageDelegate SendRaw;
        private byte[] key;
        private readonly string peerId;
        private readonly Action<string, string, bool> deviceChanged;
        private bool registered;

        public MobileConnectionHandler(LeagueConnection league, SendMessageDelegate send, string peerId, Action<string, string, bool> deviceChanged)
        {
            this.league = league;
            this.league.OnWebsocketEvent += HandleLeagueEvent;

            this.SendRaw = send;
            this.peerId = peerId;
            this.deviceChanged = deviceChanged;
            this.Send = msg => SendRaw("\"" + CryptoHelpers.EncryptAES(key, msg) + "\"");
        }

        /**
         * Called by the HubConnectionHandler when the connection with this mobile peer closes.
         */
        public void OnClose()
        {
            this.league.OnWebsocketEvent -= HandleLeagueEvent;
            if (registered) deviceChanged(peerId, null, false);
        }

        /**
         * Handles a message relayed by the local service and checks its opcode.
         */
        public void HandleMessage(dynamic msg)
        {
            if (msg is string && key != null)
            {
                try { msg = SimpleJson.DeserializeObject(CryptoHelpers.DecryptAES(key, (string)msg)); }
                catch { return; }
            }
            if (!(msg is JsonArray)) return;

            if (msg[0] == (long) MobileOpcode.Secret)
            {
                var info = CryptoHelpers.DecryptRSA((string) msg[1]);

                if (info == null)
                {
                    this.SendRaw("[" + (long) MobileOpcode.SecretResponse + ",false]");
                    return;
                }

                dynamic contents = SimpleJson.DeserializeObject(info);
                if (contents["identity"] == null || contents["device"] == null || contents["browser"] == null || contents["secret"] == null) return;
                byte[] offeredKey;
                try { offeredKey = Convert.FromBase64String((string)contents["secret"]); }
                catch { return; }
                if (offeredKey.Length != 32) return;

                // If this device is already approved, immediately respond.
                if (Persistence.IsDeviceApproved(contents["identity"]))
                {
                    key = offeredKey;
                    registered = true;
                    deviceChanged(peerId, (string)contents["device"] + " · " + (string)contents["browser"], true);
                    this.SendRaw("[" + (long) MobileOpcode.SecretResponse + ",true]");
                }
                else
                {
                    // Note: UI prompt needs to happen on an STA thread.
                    var promptThread = new Thread(() =>
                    {
                        // Else, prompt the user.
                        var window = new DeviceConnectionPrompt((string)contents["device"], (string)contents["browser"], result =>
                        {
                            // If approved, remember this device identity.
                            if (result)
                            {
                                Persistence.ApproveDevice(contents["identity"]);
                                key = offeredKey;
                                registered = true;
                                deviceChanged(peerId, (string)contents["device"] + " · " + (string)contents["browser"], true);
                            }

                            // Send the result of the prompt to the device.
                            this.SendRaw("[" + (long)MobileOpcode.SecretResponse + "," + result.ToString().ToLower() + "]");
                        });

                        window.Show();
                        window.Focus();
                        Dispatcher.Run();
                    });
                    promptThread.SetApartmentState(ApartmentState.STA);
                    promptThread.Start();
                }
            }
            else
            {
                HandleMimicMessage(msg);
            }
        }

        /**
         * Handles a message post-decryption, which is the raw message sent by the mobile client.
         */
        private async void HandleMimicMessage(dynamic msg)
        {
            if (!(msg is JsonArray)) return;

            if (msg[0] == (long) MobileOpcode.Subscribe)
            {
                var path = (string) msg[1];
                if (!observedPaths.ContainsKey(path)) observedPaths.Add(path, new Regex(path));
            }
            else if (msg[0] == (long) MobileOpcode.Unsubscribe)
            {
                var path = (string) msg[1];
                if (observedPaths.ContainsKey(path)) observedPaths.Remove(path);
            }
            else if (msg[0] == (long) MobileOpcode.Request)
            {
                var id = (long) msg[1];
                var path = (string) msg[2];
                var method = (string) msg[3];
                var body = (string) msg[4];

                if (id < 0 || path == null || path.Length > 1024 || !path.StartsWith("/") || path.StartsWith("//")
                    || path.Contains("..") || path.Contains("\\") || path.Contains("\r") || path.Contains("\n")
                    || body != null && body.Length > 65536
                    || !(method == "GET" || method == "POST" || method == "PUT" || method == "PATCH" || method == "DELETE")) return;

                if (method == "GET" && path.StartsWith("/lol-game-data/assets/", StringComparison.Ordinal)
                    && (path.EndsWith(".png", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".jpg", StringComparison.OrdinalIgnoreCase)
                        || path.EndsWith(".jpeg", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".webp", StringComparison.OrdinalIgnoreCase)))
                {
                    try
                    {
                        var bytes = await league.GetAsset(path);
                        var mime = path.EndsWith(".png", StringComparison.OrdinalIgnoreCase) ? "image/png"
                            : path.EndsWith(".webp", StringComparison.OrdinalIgnoreCase) ? "image/webp" : "image/jpeg";
                        var dataUrl = "data:" + mime + ";base64," + Convert.ToBase64String(bytes);
                        Send("[" + (long)MobileOpcode.Response + "," + id + ",200," + SimpleJson.SerializeObject(dataUrl) + "]");
                    }
                    catch
                    {
                        Send("[" + (long)MobileOpcode.Response + "," + id + ",404,null]");
                    }
                    return;
                }

                var result = await league.Request(method, path, body);
                var contents = await result.Content.ReadAsStringAsync();
                if (contents.IsNullOrEmpty()) contents = "null";

                Send("[" + (long) MobileOpcode.Response + "," + id + "," + (long) result.StatusCode + "," + contents + "]");
            }
            else if (msg[0] == (long) MobileOpcode.Version)
            {
                Send("[" + (long) MobileOpcode.VersionResponse + ", \"" + Program.VERSION + "\", \"" + Environment.MachineName + "\"]");
            }
        }

        /**
         * Handles an update coming from the League socket.
         */
        private void HandleLeagueEvent(OnWebsocketEventArgs ev)
        {
            if (!observedPaths.Values.Any(x => x.IsMatch(ev.Path))) return;

            var status = ev.Type.Equals("Create") || ev.Type.Equals("Update") ? 200 : 404;
            Send("[" + (long) MobileOpcode.Update + ",\"" + ev.Path + "\"," + status + "," + (ev.Data != null ? ev.Data.ToString() : "null") + "]");
        }
    }

    enum MobileOpcode : long
    {
        // Mobile -> Conduit, sends encrypted shared secret.
        Secret = 1,

        // Conduit <- Mobile, sends result of secret negotiation. If true, rest of communications is encrypted.
        SecretResponse = 2,

        // Mobile -> Conduit, request version
        Version = 3,

        // Conduit <- Mobile, send version
        VersionResponse = 4,

        // Mobile -> Conduit, subscribe to LCU updates that match regex
        Subscribe = 5,

        // Mobile -> Conduit, unsibscribe to LCU updates that match regex
        Unsubscribe = 6,

        // Mobile -> Conduit, make LCU request
        Request = 7,

        // Conduit -> Mobile, response of a previous request message.
        Response = 8,

        // Conduit -> Mobile, when any subscribed endpoint gets an update
        Update = 9
    }
}

