using System;
using System.IO;

namespace Conduit
{
    public class DebugLogger
    {
        public static DebugLogger Global = new DebugLogger("global.txt");

        private StreamWriter writer;

        /** Full path of the log file, shown and tailed by the debug window. */
        public string FilePath { get; }

        public DebugLogger(string fileName)
        {
            FilePath = Path.Combine(Persistence.DATA_DIRECTORY, fileName);
            writer = new StreamWriter(FilePath, true);
            writer.AutoFlush = true;
            writer.WriteLine($"\n\n\n --- {DateTime.Now.ToString("dd/MM/yyyy HH:mm:ss")} --- ");
            writer.WriteLine($"Started logging to {fileName}...");
        }

        public void WriteError(string error)
        {
            writer.WriteLine($"[ERROR {DateTime.Now.ToString("HH:mm:ss")}] {error}");
        }

        public void WriteMessage(string message)
        {
            writer.WriteLine($"[MSG {DateTime.Now.ToString("HH:mm:ss")}] {message}");
        }

        public void WriteWarning(string warning)
        {
            writer.WriteLine($"[WRN {DateTime.Now.ToString("HH:mm:ss")}] {warning}");
        }
    }
}
