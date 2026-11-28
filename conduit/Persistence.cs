using Microsoft.Win32;
using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Xml.Serialization;

namespace Conduit
{
    /**
     * Stores the local pairing code, device approvals, and Conduit's keypair.
     */
    class Persistence
    {
        public static string DATA_DIRECTORY = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Mimic");
        public static event Action OnHubCodeChanged;

        private static readonly string HUB_CODE_PATH = Path.Combine(DATA_DIRECTORY, "local-code");
        private static readonly string KEYPAIR_PATH = Path.Combine(DATA_DIRECTORY, "keys");
        private static readonly string DEVICES_PATH = Path.Combine(DATA_DIRECTORY, "devices");
        // Present when the main window's close button should keep Mimic running in the tray.
        private static readonly string CLOSE_TO_TRAY_PATH = Path.Combine(DATA_DIRECTORY, "close-to-tray");
        private static readonly RegistryKey BOOT_KEY = Registry.CurrentUser.OpenSubKey("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run", true);

        static Persistence()
        {
            // Create directory if needed.
            if (!Directory.Exists(DATA_DIRECTORY)) Directory.CreateDirectory(DATA_DIRECTORY);
        }

        /** @returns whether closing the main window keeps Mimic running in the tray instead of quitting. */
        public static bool ClosesToTray()
        {
            return File.Exists(CLOSE_TO_TRAY_PATH);
        }

        public static void SetClosesToTray(bool enabled)
        {
            if (enabled) File.WriteAllText(CLOSE_TO_TRAY_PATH, "");
            else if (File.Exists(CLOSE_TO_TRAY_PATH)) File.Delete(CLOSE_TO_TRAY_PATH);
        }

        /**
         * Returns this PC's local pairing code, or null if none is stored.
         */
        public static string GetHubCode()
        {
            try
            {
                if (!File.Exists(HUB_CODE_PATH)) return null;
                return File.ReadAllText(HUB_CODE_PATH);
            }
            catch
            {
                // If we have an error, just ignore it and return null.
                return null;
            }
        }

        /** Stores the code assigned by this PC's local Mimic service. */
        public static void SetHubCode(string code)
        {
            File.WriteAllText(HUB_CODE_PATH, code);

            // Invoke listeners
            OnHubCodeChanged?.Invoke();
        }

        /**
         * Checks if the specified device UUID has been seen and approved before.
         */
        public static bool IsDeviceApproved(string deviceUUID)
        {
            try
            {
                if (!File.Exists(DEVICES_PATH)) return false;

                var contents = File.ReadAllLines(DEVICES_PATH);
                return contents.Any(x => x == deviceUUID);
            }
            catch
            {
                // Ignore errors.
                return false;
            }
        }

        /**
         * Adds the specified device UUID to the list of approved devices. Note: this
         * does not check if the device was previously approved, calling this with an
         * approved device will lead to duplicate entries.
         */
        public static void ApproveDevice(string deviceUUID)
        {
            try
            {
                // Simply append the UUID to the list of approved devices. This will
                // create the file if it did not yet exist.
                File.AppendAllText(DEVICES_PATH, deviceUUID + "\n");
            }
            catch
            {
                // Ignore errors.
            }
        }

        /** Returns how many devices have been approved and are remembered. */
        public static int GetApprovedDeviceCount()
        {
            try
            {
                if (!File.Exists(DEVICES_PATH)) return 0;
                return File.ReadAllLines(DEVICES_PATH).Where(x => !String.IsNullOrWhiteSpace(x)).Distinct().Count();
            }
            catch
            {
                return 0;
            }
        }

        /** Forgets every approved device, so each phone has to be approved again on its next connection. */
        public static void ForgetApprovedDevices()
        {
            if (File.Exists(DEVICES_PATH)) File.Delete(DEVICES_PATH);
        }

        /**
         * Checks if conduit is configured to launch at startup.
         */
        public static bool LaunchesAtStartup()
        {
            // Update path to current executable if we moved.
            var exists = BOOT_KEY.GetValue(Program.APP_NAME) != null;

            if (exists)
            {
                BOOT_KEY.SetValue(Program.APP_NAME, Assembly.GetExecutingAssembly().Location);
            }

            return exists;
        }

        /**
         * Toggles whether or not mimic should launch at startup.
         */
        public static void ToggleLaunchAtStartup()
        {
            if (LaunchesAtStartup())
            {
                BOOT_KEY.DeleteValue(Program.APP_NAME);
            } else
            {
                BOOT_KEY.SetValue(Program.APP_NAME, Assembly.GetExecutingAssembly().Location);
            }
        }

        /**
         * Either loads the stored keys into a new RSACryptoServiceProvider, or generates
         * new keys and stores them.
         */
        public static RSACryptoServiceProvider GetRSAProvider()
        {
            try
            {
                // The stored file doesn't exist, generate a new one.
                if (!File.Exists(KEYPAIR_PATH)) return GenerateAndStoreKeys();

                // Else, import from XML.
                var reader = new StringReader(File.ReadAllText(KEYPAIR_PATH));
                var deserializer = new XmlSerializer(typeof(RSAParameters));
                var rsaParams = (RSAParameters) deserializer.Deserialize(reader);

                var provider = new RSACryptoServiceProvider();
                provider.ImportParameters(rsaParams);

                return provider;
            }
            catch
            {
                // Something bad happened. Regen our keys.
                return GenerateAndStoreKeys();
            }
        }

        /**
         * Utility helper to generate and store a new set of 2048bit RSA keys.
         */
        private static RSACryptoServiceProvider GenerateAndStoreKeys()
        {
            var provider = new RSACryptoServiceProvider(2048);

            // Write the constants as XML to file.
            var writer = new StringWriter();
            var serializer = new XmlSerializer(typeof(RSAParameters));
            serializer.Serialize(writer, provider.ExportParameters(true));
            File.WriteAllText(KEYPAIR_PATH, writer.ToString());

            return provider;
        }
    }
}
