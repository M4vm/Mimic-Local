using System;
using System.Collections.Generic;
using WebSocketSharp;

namespace Conduit
{
    /**
     * Handles the local Mimic WebSocket and delegates mobile sessions to their handlers.
     */
    class HubConnectionHandler
    {
        private WebSocket socket;
        private LeagueConnection league;
        private Dictionary<string, MobileConnectionHandler> connections = new Dictionary<string, MobileConnectionHandler>();

        public event Action OnClose;
        public bool IsOpen => !hasClosed && socket != null && socket.ReadyState == WebSocketState.Open;
        public event Action<string, string, bool> OnDeviceChanged;
        private bool hasClosed = false;

        public HubConnectionHandler(LeagueConnection league)
        {
            this.league = league;

            // The registered code and public key stay on this PC/LAN service.
            socket = new WebSocket(
                Program.HUB_WS
                    + "?code=" + Uri.EscapeDataString(Persistence.GetHubCode())
                    + "&publicKey=" + Uri.EscapeDataString(CryptoHelpers.ExportPublicKey())
            );
            socket.Origin = Program.HUB;

            socket.OnMessage += HandleMessage;
            socket.OnClose += (sender, ev) =>
            {
                // Invoke the close handler unless we explicitly triggered this closure.
                // Note that we invoke the event handler and close ourselves as well.
                // This means that in all cases, anyone listening to the closure event does
                // not have to close us. They only need to call Close on us if we want to
                // terminate a connection that is still stable.
                if (!hasClosed)
                {
                    OnClose?.Invoke();
                    Close();
                }
            };
        }

        /**
         * Opens the connection to the local service. Must be called after subscribing to OnClose,
         * otherwise a failed connection attempt is never reported and no reconnect is scheduled.
         * Returns whether the socket is open.
         */
        public bool Connect()
        {
            if (hasClosed) return false;
            socket.Connect();
            if (socket != null && socket.ReadyState == WebSocketState.Open) return true;

            // websocket-sharp does not always raise OnClose for a failed handshake.
            if (!hasClosed)
            {
                OnClose?.Invoke();
                Close();
            }
            return false;
        }

        /**
         * Closes the connection with the hub. Should be invoked when League closes.
         */
        public void Close()
        {
            if (hasClosed) return;
            hasClosed = true;

            // Close socket.
            if (socket.ReadyState == WebSocketState.Open) socket.Close();

            // Call destructors for mobile connections.
            foreach (var connection in connections.Values) connection.OnClose();

            // Release resources.
            socket = null;
            league = null;

            connections.Clear();
            connections = null;
        }

        private void HandleMessage(object sender, MessageEventArgs ev)
        {
            if (!ev.IsText) return;

            dynamic contents = SimpleJson.DeserializeObject(ev.Data);
            if (!(contents is JsonArray)) return;

            // We got a new connection!
            if (contents[0] == (long) RiftOpcode.Open)
            {
                if (connections.ContainsKey(contents[1])) return;

                connections.Add(contents[1], new MobileConnectionHandler(league, msg =>
                {
                    socket.Send("[" + (long) RiftOpcode.Reply + ",\"" + contents[1] + "\"," + msg + "]");
                }, (string)contents[1], (peer, name, connected) => OnDeviceChanged?.Invoke(peer, name, connected)));
            }
            else if (contents[0] == (long) RiftOpcode.Message)
            {
                if (!connections.ContainsKey(contents[1])) return;
            
                connections[contents[1]].HandleMessage(contents[2]);
            }
            else if (contents[0] == (long) RiftOpcode.Close)
            {
                if (!connections.ContainsKey(contents[1])) return;

                connections[contents[1]].OnClose();
                connections.Remove(contents[1]);
            }
        }

        public void DisconnectPeer(string peer)
        {
            if (socket == null || socket.ReadyState != WebSocketState.Open || !connections.ContainsKey(peer)) return;
            socket.Send("[" + (long)RiftOpcode.Disconnect + ",\"" + peer + "\"]");
            connections[peer].OnClose();
            connections.Remove(peer);
        }
    }

    /**
     * Represents an operation sent by the hub. Incomplete, contains only definitions we're interested in.
     */
    enum RiftOpcode : long
    {
        // New connection from mobile client.
        Open = 1,

        // New message from previously connected client.
        Message = 2,

        // Mobile client connection closed.
        Close = 3,

        // Send a message to a mobile connected peer.
        Reply = 7,

        // Desktop requests that Rift closes a phone connection.
        Disconnect = 9
    }
}
