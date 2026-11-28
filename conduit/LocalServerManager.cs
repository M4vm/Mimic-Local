using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using System.Threading;
using System.Security.Cryptography;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;

namespace Conduit
{
    /** Starts and owns the local Node service for the lifetime of Mimic. */
    class LocalServerManager
    {
        private readonly object sync = new object();
        private readonly Timer restartTimer;
        private Process process;
        private volatile bool stopping;
        private volatile bool manuallyStopped;
        public string ControlToken { get; private set; }

        public event Action OnStatusChanged;
        public string Status { get; private set; } = "Starting";
        public int Port { get; private set; } = Program.DEFAULT_PORT;
        public string Error { get; private set; }
        /** True when the user pressed Stop; false when the service is stopped because it failed or crashed. */
        public bool IsStoppedByUser => manuallyStopped;
        public string MdnsHost
        {
            get
            {
                var host = Dns.GetHostName().ToLowerInvariant();
                host = Regex.Replace(host, @"[^a-z0-9-]", "-").Trim('-');
                if (host.Length > 55) host = host.Substring(0, 55);
                return (String.IsNullOrEmpty(host) ? "mimic-local" : host) + ".local";
            }
        }

        public LocalServerManager()
        {
            restartTimer = new Timer(_ => Start(), null, Timeout.Infinite, Timeout.Infinite);
        }

        public void Start()
        {
            lock (sync)
            {
                if (stopping || manuallyStopped || (process != null && !process.HasExited)) return;
                process = null;
                Status = "Starting";
                Error = null;
                NotifyChanged();
            }

            try
            {
                var serviceRoot = FindServiceRoot();
                var nodeScript = Path.Combine(serviceRoot, "rift", "dist", "index.js");
                var webIndex = Path.Combine(serviceRoot, "web", "dist", "index.html");
                if (!File.Exists(nodeScript) || !File.Exists(webIndex))
                    throw new FileNotFoundException("Build the local service and web interface before starting Mimic.");

                // Conduit is single-instance, so any service already running from this install
                // was orphaned by an earlier Conduit. It holds the port and a control token we
                // don't know, which breaks pairing, so stop it before starting our own.
                StopStaleServices(nodeScript);

                var startInfo = new ProcessStartInfo
                {
                    FileName = FindNode(serviceRoot),
                    Arguments = "\"" + nodeScript + "\"",
                    WorkingDirectory = Path.Combine(serviceRoot, "rift"),
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    RedirectStandardInput = true,
                    CreateNoWindow = true
                };
                startInfo.EnvironmentVariables["PORT"] = Environment.GetEnvironmentVariable("MIMIC_PORT") ?? Program.DEFAULT_PORT.ToString();
                var tokenBytes = new byte[32];
                using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(tokenBytes);
                ControlToken = BitConverter.ToString(tokenBytes).Replace("-", "").ToLowerInvariant();
                startInfo.EnvironmentVariables["MIMIC_CONTROL_TOKEN"] = ControlToken;

                var child = new Process { StartInfo = startInfo, EnableRaisingEvents = true };
                child.OutputDataReceived += HandleOutput;
                child.ErrorDataReceived += HandleError;
                child.Exited += HandleExit;
                if (!child.Start()) throw new InvalidOperationException("The local service process did not start.");
                child.BeginOutputReadLine();
                child.BeginErrorReadLine();

                lock (sync) process = child;
            }
            catch (Exception ex)
            {
                Status = "Stopped";
                Error = ex.Message;
                NotifyChanged();
                restartTimer.Change(5000, Timeout.Infinite);
            }
        }

        public async Task<string> GetPairingTokenAsync(string code)
        {
            using (var client = new HttpClient())
            {
                var request = new HttpRequestMessage(HttpMethod.Post, "http://127.0.0.1:" + Port + "/api/pairing-token");
                request.Headers.Add("X-Mimic-Control-Token", ControlToken);
                request.Content = new StringContent("{\"code\":\"" + code + "\"}", Encoding.UTF8, "application/json");
                var response = await client.SendAsync(request);
                response.EnsureSuccessStatusCode();
                dynamic data = SimpleJson.DeserializeObject(await response.Content.ReadAsStringAsync());
                return data["token"];
            }
        }

        private void HandleOutput(object sender, DataReceivedEventArgs e)
        {
            if (String.IsNullOrWhiteSpace(e.Data)) return;
            var match = Regex.Match(e.Data, @"^MIMIC_SERVER_READY\s+(\d+)\s+(.+)$");
            if (match.Success)
            {
                int port;
                if (Int32.TryParse(match.Groups[1].Value, out port))
                {
                    Port = port;
                    Program.SetLocalPort(port);
                    Status = "Running";
                    Error = null;
                    NotifyChanged();
                }
            }
            else if (e.Data == "MIMIC_SERVER_STOPPED")
            {
                Status = "Stopped";
                NotifyChanged();
            }
            else
            {
                // Keep the service's normal output (connections, pairing) in the log the debug window shows.
                DebugLogger.Global.WriteMessage("Local server: " + e.Data);
            }
        }

        private void HandleError(object sender, DataReceivedEventArgs e)
        {
            if (String.IsNullOrWhiteSpace(e.Data)) return;
            Error = e.Data;
            DebugLogger.Global.WriteError("Local server: " + e.Data);
        }

        private void HandleExit(object sender, EventArgs e)
        {
            if (stopping) return;
            Status = "Stopped";
            NotifyChanged();
            if (!manuallyStopped) restartTimer.Change(5000, Timeout.Infinite);
        }

        private void NotifyChanged()
        {
            OnStatusChanged?.Invoke();
        }

        private static void StopStaleServices(string nodeScript)
        {
            try
            {
                var scriptPath = Path.GetFullPath(nodeScript);
                using (var searcher = new System.Management.ManagementObjectSearcher(
                    "SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'node.exe'"))
                using (var results = searcher.Get())
                {
                    foreach (var entry in results.OfType<System.Management.ManagementObject>())
                    {
                        var commandLine = entry["CommandLine"] as string;
                        if (commandLine == null || commandLine.IndexOf(scriptPath, StringComparison.OrdinalIgnoreCase) < 0) continue;
                        try
                        {
                            using (var stale = Process.GetProcessById(Convert.ToInt32(entry["ProcessId"])))
                            {
                                DebugLogger.Global.WriteWarning("Stopping orphaned local Mimic service (PID " + stale.Id + ").");
                                stale.Kill();
                                stale.WaitForExit(3000);
                            }
                        }
                        catch (Exception ex)
                        {
                            DebugLogger.Global.WriteWarning("Could not stop orphaned local Mimic service: " + ex.Message);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                DebugLogger.Global.WriteWarning("Could not check for orphaned local Mimic services: " + ex.Message);
            }
        }

        /**
         * Picks the Node.js to run the local service with: MIMIC_NODE if set, then the node.exe
         * bundled with a release (node\node.exe next to the service), then node from PATH.
         */
        private static string FindNode(string serviceRoot)
        {
            var configured = Environment.GetEnvironmentVariable("MIMIC_NODE");
            if (!String.IsNullOrWhiteSpace(configured)) return configured;

            var bundled = Path.Combine(serviceRoot, "node", "node.exe");
            if (File.Exists(bundled)) return bundled;

            return "node";
        }

        private static string FindServiceRoot()
        {
            var configured = Environment.GetEnvironmentVariable("MIMIC_LOCAL_ROOT");
            if (!String.IsNullOrWhiteSpace(configured) && Directory.Exists(configured)) return configured;

            var candidates = new[] { AppDomain.CurrentDomain.BaseDirectory, Environment.CurrentDirectory };
            foreach (var candidate in candidates)
            {
                var directory = new DirectoryInfo(candidate);
                while (directory != null)
                {
                    if (File.Exists(Path.Combine(directory.FullName, "rift", "dist", "index.js"))
                        && File.Exists(Path.Combine(directory.FullName, "web", "dist", "index.html")))
                        return directory.FullName;
                    directory = directory.Parent;
                }
            }
            throw new DirectoryNotFoundException("Could not locate the built Mimic Local service. Set MIMIC_LOCAL_ROOT to the repository or install directory.");
        }

        public string[] GetLanAddresses()
        {
            try
            {
                return NetworkInterface.GetAllNetworkInterfaces()
                    .Where(x => x.OperationalStatus == OperationalStatus.Up && x.NetworkInterfaceType != NetworkInterfaceType.Loopback)
                    .OrderByDescending(x => x.NetworkInterfaceType == NetworkInterfaceType.Ethernet || x.NetworkInterfaceType == NetworkInterfaceType.Wireless80211)
                    .SelectMany(x => x.GetIPProperties().UnicastAddresses)
                    .Where(x => x.Address.AddressFamily == AddressFamily.InterNetwork
                        && !IPAddress.IsLoopback(x.Address)
                        && !x.Address.ToString().StartsWith("169.254."))
                    .Select(x => x.Address.ToString())
                    .Distinct()
                    .OrderByDescending(IsPrivateAddress)
                    .ToArray();
            }
            catch { return new string[0]; }
        }

        private static bool IsPrivateAddress(string address)
        {
            var bytes = IPAddress.Parse(address).GetAddressBytes();
            return bytes[0] == 10
                || (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31)
                || (bytes[0] == 192 && bytes[1] == 168);
        }

        public void StartServer()
        {
            manuallyStopped = false;
            Start();
        }

        public void StopServer()
        {
            manuallyStopped = true;
            restartTimer.Change(Timeout.Infinite, Timeout.Infinite);
            StopChild();
            Status = "Stopped";
            NotifyChanged();
        }

        public void Stop()
        {
            lock (sync)
            {
                stopping = true;
                restartTimer.Change(Timeout.Infinite, Timeout.Infinite);
            }
            StopChild();
            Status = "Stopped";
            NotifyChanged();
        }

        private void StopChild()
        {
            Process child;
            lock (sync) { child = process; process = null; }
            if (child == null) return;
            try
            {
                if (!child.HasExited)
                {
                    child.StandardInput.WriteLine("shutdown");
                    child.StandardInput.Flush();
                    if (!child.WaitForExit(6500)) child.Kill();
                }
            }
            catch { }
            child.Dispose();
        }
    }
}
