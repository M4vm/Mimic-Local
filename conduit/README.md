# :electric_plug: Mimic - Conduit

Windows tray application that detects the local League client, starts the LAN web service, and bridges phone requests to the LCU. It uses WebSockets to communicate with the LCU and local service. The service is started on port 3000 by default and automatically selects another available port if needed. Settings shows the current LAN URL and service status. Conduit keeps the LCU port and password local to the PC.

Conduit polls for `LeagueClientUx`, reads the local `lockfile` when available, and falls back to the client's local process arguments for its ephemeral port and password. It reconnects on client startup, shutdown, or restart. No LCU address or credential needs to be entered manually.

## Development

Simply opening the `MimicConduit.sln` file in [Visual Studio](https://www.visualstudio.com) should install all dependencies via NuGet and be ready to go. Packaging for release is as simple as choosing the release target and building, since Fody.Costura will automatically include the required .dlls in the resulting exe.

## License

The conduit component of Mimic is released under the [MIT](https://github.com/molenzwiebel/Mimic/blob/master/LICENSE) license. See the index README for more info.
