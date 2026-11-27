using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace Conduit
{
    /** Discovers League and reads its local LCU credentials without exposing them to the web client. */
    static class LeagueUtils
    {
        private static readonly Regex AUTH_TOKEN_REGEX = new Regex(@"--remoting-auth-token=([^\s""]+)", RegexOptions.Compiled);
        private static readonly Regex PORT_REGEX = new Regex("--app-port=(\\d+)", RegexOptions.Compiled);
        private static string detectionStatus = "Searching for League of Legends...";

        public static string DetectionStatus => detectionStatus;

        public static Tuple<Process, string, string> GetLeagueStatus()
        {
            Process[] clients;
            try
            {
                clients = Process.GetProcessesByName("LeagueClientUx");
            }
            catch (Exception ex)
            {
                detectionStatus = "Unable to inspect League processes: " + ex.Message;
                return null;
            }

            if (clients.Length == 0)
            {
                detectionStatus = IsInstalled()
                    ? "League is installed but not running."
                    : "League is not installed or no installation was found.";
                return null;
            }

            detectionStatus = "League process detected; waiting for local LCU credentials...";
            foreach (var process in clients)
            {
                var keepProcess = false;
                try
                {
                    string commandLine = null;
                    string executablePath = null;
                    using (var searcher = new ManagementObjectSearcher(
                        "SELECT CommandLine, ExecutablePath FROM Win32_Process WHERE ProcessId = " + process.Id))
                    using (var results = searcher.Get())
                    {
                        var entry = results.OfType<ManagementObject>().FirstOrDefault();
                        if (entry != null)
                        {
                            commandLine = entry["CommandLine"] as string;
                            executablePath = entry["ExecutablePath"] as string;
                        }
                    }

                    if (String.IsNullOrWhiteSpace(executablePath))
                    {
                        try { executablePath = process.MainModule.FileName; }
                        catch { }
                    }

                    var credentials = ReadLockfile(executablePath);
                    if (credentials == null)
                        credentials = ReadCommandLineCredentials(commandLine);

                    if (credentials != null)
                    {
                        detectionStatus = "League client detected; connecting to its local API...";
                        keepProcess = true;
                        return Tuple.Create(process, credentials.Item1, credentials.Item2);
                    }

                    if (String.IsNullOrWhiteSpace(commandLine) && !Administrator.IsAdmin())
                    {
                        detectionStatus = "League is running with elevated permissions; run Mimic at the same permission level to connect.";
                        return null;
                    }
                }
                catch (Exception ex)
                {
                    DebugLogger.Global.WriteError("Could not inspect the League client process: " + ex.Message);
                }
                finally
                {
                    if (!keepProcess) process.Dispose();
                }
            }

            detectionStatus = "League is running; waiting for its local lockfile and API credentials.";
            return null;
        }

        private static Tuple<string, string> ReadLockfile(string executablePath)
        {
            if (String.IsNullOrWhiteSpace(executablePath)) return null;
            var executableDirectory = Path.GetDirectoryName(executablePath);
            if (String.IsNullOrWhiteSpace(executableDirectory)) return null;

            var candidates = new[]
            {
                Path.Combine(executableDirectory, "lockfile"),
                Path.Combine(executableDirectory, "LeagueClient.lockfile"),
                Path.Combine(executableDirectory, "LeagueClient", "lockfile"),
                Path.Combine(Directory.GetParent(executableDirectory)?.FullName ?? executableDirectory, "lockfile")
            };

            foreach (var path in candidates.Distinct())
            {
                try
                {
                    if (!File.Exists(path)) continue;
                    // League keeps the lockfile open for writing, so share access instead of File.ReadAllText.
                    string contents;
                    using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                    using (var reader = new StreamReader(stream))
                        contents = reader.ReadToEnd();
                    var fields = contents.Trim().Split(':');
                    int port;
                    if (fields.Length >= 5
                        && Int32.TryParse(fields[2], out port)
                        && port > 0 && port <= 65535
                        && !String.IsNullOrWhiteSpace(fields[3]))
                    {
                        return Tuple.Create(fields[3], fields[2]);
                    }
                }
                catch (Exception ex)
                {
                    DebugLogger.Global.WriteWarning("Could not read a League lockfile: " + ex.Message);
                }
            }
            return null;
        }

        private static Tuple<string, string> ReadCommandLineCredentials(string commandLine)
        {
            if (String.IsNullOrWhiteSpace(commandLine)) return null;
            var tokenMatch = AUTH_TOKEN_REGEX.Match(commandLine);
            var portMatch = PORT_REGEX.Match(commandLine);
            int port;
            if (!tokenMatch.Success || !portMatch.Success
                || !Int32.TryParse(portMatch.Groups[1].Value, out port)
                || port <= 0 || port > 65535)
                return null;
            return Tuple.Create(tokenMatch.Groups[1].Value, portMatch.Groups[1].Value);
        }

        private static bool IsInstalled()
        {
            var roots = new[]
            {
                Environment.GetEnvironmentVariable("ProgramFiles"),
                Environment.GetEnvironmentVariable("ProgramFiles(x86)"),
                Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData)
            }.Where(x => !String.IsNullOrWhiteSpace(x));

            if (roots.Any(root => File.Exists(Path.Combine(root, "Riot Games", "League of Legends", "LeagueClient.exe"))))
                return true;
            if (File.Exists(@"C:\Riot Games\League of Legends\LeagueClient.exe")) return true;

            var installsFile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Riot Games", "RiotClientInstalls.json");
            try
            {
                if (File.Exists(installsFile) && File.ReadAllText(installsFile).IndexOf("league_of_legends", StringComparison.OrdinalIgnoreCase) >= 0)
                    return true;
            }
            catch { }

            return ReadInstallLocation(Registry.LocalMachine) || ReadInstallLocation(Registry.CurrentUser);
        }

        private static bool ReadInstallLocation(RegistryKey root)
        {
            var keys = new[]
            {
                @"SOFTWARE\Riot Games, Inc\League of Legends",
                @"SOFTWARE\WOW6432Node\Riot Games, Inc\League of Legends"
            };
            foreach (var keyName in keys)
            {
                try
                {
                    using (var key = root.OpenSubKey(keyName))
                    {
                        var path = key == null ? null : key.GetValue("Path") as string;
                        if (!String.IsNullOrWhiteSpace(path) && File.Exists(Path.Combine(path, "LeagueClient.exe"))) return true;
                    }
                }
                catch { }
            }
            return false;
        }
    }
}
