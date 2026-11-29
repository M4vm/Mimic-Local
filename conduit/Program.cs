using System;
using System.Threading;

namespace Conduit
{
    class Program
    {
        public static string APP_NAME = "Mimic Conduit";
        // Bump with every change: minor for features or visible UI changes, patch for fixes.
        // Keep AssemblyVersion/AssemblyFileVersion in Properties/AssemblyInfo.cs in sync.
        public static string VERSION = "2.19.0";
        public const int DEFAULT_PORT = 3000;

        public static string HUB_WS = "ws://127.0.0.1:3000/conduit";
        public static string HUB = "http://127.0.0.1:3000";

        private static App _instance;
        private static Mutex singleInstanceMutex;

        public static void SetLocalPort(int port)
        {
            HUB = "http://127.0.0.1:" + port;
            HUB_WS = "ws://127.0.0.1:" + port + "/conduit";
        }

        [STAThread]
        public static void Main()
        {
            bool createdNew;
            singleInstanceMutex = new Mutex(true, "Local\\MimicLocal.SingleInstance", out createdNew);
            if (!createdNew) return;

            // Start the application.
            try
            {
                _instance = new App();
                _instance.InitializeComponent();
                _instance.Run();
            }
            finally
            {
                singleInstanceMutex.ReleaseMutex();
                singleInstanceMutex.Dispose();
            }
        }
    }
}
