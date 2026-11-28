using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace Conduit
{
    /** Pairing details shown to the user: the QR link and the values it is built from. */
    class PairingDetails
    {
        public string Code { get; set; }
        public string Token { get; set; }
        public DateTime ExpiresUtc { get; set; }
        public int Port { get; set; }
        public string[] Addresses { get; set; }

        /** The LAN address phones should use, or null when this PC has no usable network. */
        public string Address => Addresses.FirstOrDefault();

        /** The full link encoded in the QR code, or null when there is no LAN address. */
        public string Url => Address == null ? null
            : "http://" + Address + ":" + Port + "/?code=" + Uri.EscapeDataString(Code) + "&pair=" + Uri.EscapeDataString(Token);
    }

    /**
     * Keeps a valid temporary pairing token for the running local service and shares it
     * between the main window (QR code) and the debug window. Tokens live inside the Node
     * process and last ten minutes, so they are renewed shortly before they expire and
     * discarded whenever the service stops.
     */
    class PairingManager
    {
        private static readonly TimeSpan TokenLifetime = TimeSpan.FromMinutes(10);
        private static readonly TimeSpan RenewBefore = TimeSpan.FromMinutes(2);

        private readonly LocalServerManager server;
        private readonly SemaphoreSlim gate = new SemaphoreSlim(1, 1);
        private string code;
        private string token;
        private DateTime expiresUtc = DateTime.MinValue;

        public event Action Changed;
        public PairingDetails Current { get; private set; }
        public string LastError { get; private set; }

        public PairingManager(LocalServerManager server)
        {
            this.server = server;
        }

        /** Renews the token if needed (or when forced) and recomputes the details. */
        public async Task RefreshAsync(bool force = false)
        {
            if (server.Status != "Running")
            {
                Invalidate();
                return;
            }

            var currentCode = Persistence.GetHubCode();
            if (String.IsNullOrEmpty(currentCode))
            {
                // No code yet: Conduit registers with the service once League has connected.
                Publish(null);
                return;
            }

            await gate.WaitAsync();
            try
            {
                if (force || currentCode != code || token == null || expiresUtc - DateTime.UtcNow < RenewBefore)
                {
                    token = await server.GetPairingTokenAsync(currentCode);
                    code = currentCode;
                    expiresUtc = DateTime.UtcNow + TokenLifetime;
                }
                LastError = null;
            }
            catch (Exception ex)
            {
                LastError = ex.Message;
                DebugLogger.Global.WriteWarning("Could not get a pairing token: " + ex.Message);
                token = null;
                Publish(null);
                return;
            }
            finally
            {
                gate.Release();
            }

            Publish(new PairingDetails
            {
                Code = code,
                Token = token,
                ExpiresUtc = expiresUtc,
                Port = server.Port,
                Addresses = server.GetLanAddresses()
            });
        }

        /** Forgets the current token, e.g. because the service process stopped. */
        public void Invalidate()
        {
            token = null;
            code = null;
            expiresUtc = DateTime.MinValue;
            Publish(null);
        }

        private void Publish(PairingDetails details)
        {
            var previous = Current;
            var same = previous == null ? details == null
                : details != null && previous.Url == details.Url && previous.ExpiresUtc == details.ExpiresUtc
                    && previous.Addresses.SequenceEqual(details.Addresses);
            if (same) return;
            Current = details;
            Changed?.Invoke();
        }
    }
}
