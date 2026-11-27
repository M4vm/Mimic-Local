> [!CAUTION]
> This open source version of Mimic is no longer maintained. Thanks for all the positive feedback over the years!

![Mimic Logo](assets/mimic-logo.png?raw=true)

# :satellite: Mimic
The new League client. Except it's on your phone.

Mimic is a different UI for the new League client that renders on your phone as a webpage instead of an application on your computer. It allows you to go through the game setup flow (from lobby until the end of champ select) from the safety of your toilet seat.

This fork contains the source code for Mimic Local.

## Running Mimic on your LAN

The phone interface and pairing service run on the League PC. No Mimic account or hosted Mimic service is used.

### Requirements

- Windows 10 or 11.
- Visual Studio 2022 with the .NET desktop development workload and .NET Framework 4.6.1 targeting pack.
- Node.js and Yarn Classic (1.x). Install the web and Rift dependencies before building.
- League of Legends installed on the PC.

### Build and start

1. Build the web interface: `cd web`, `yarn install`, then `yarn build`.
2. Install Rift's dependencies: `cd rift`, then `yarn install`.
3. Open `conduit/Conduit.sln` in Visual Studio and build the Release configuration. The Conduit project runs `yarn bundle` for Rift as part of the build, so its WebSocket size limits and relay code stay in sync with source.
4. Run `conduit/bin/Release/Conduit.exe`. Conduit starts the local service and opens the Server Management window.
5. Start League. Scan the QR code from a phone on the same private network, or open the displayed LAN URL. Approve each new device on the PC.

The server tries port `3000` first and selects another available port if needed. Its management window shows server and LCU status, the LAN address, QR code, pairing details, and connected devices. The QR code includes a temporary pairing token that expires after ten minutes. Multiple approved phones can use the same League session. Conduit keeps League credentials on the PC; the browser and phones never receive the lockfile or LCU password.

The local service advertises `_mimiclocal._tcp` through mDNS. If discovery is unavailable, use the displayed LAN IP and port. `MIMIC_PORT` selects the starting port; `MIMIC_LOCAL_ROOT` and `MIMIC_NODE` are optional install-layout overrides. After dependencies are installed and the web assets are built, LAN pairing and League controls do not require internet access.

Champion, summoner spell, and rune metadata is loaded from the running League client's local asset API. Champion and summoner spell images are fetched through Conduit and cached on the PC under `%LOCALAPPDATA%\Mimic\AssetCache`; no Mimic or CDN image server is required. Champion search uses the local champion catalog and respects the LCU pickable/bannable lists when they are available.

### Troubleshooting

- If the page does not load, confirm the management window says **Server status: Running**, then use its current LAN URL. Allow Mimic through Windows Firewall on the Private network profile if prompted.
- If League shows as detected but the LCU is not connected, make sure Conduit and League run at the same privilege level and allow a few seconds for automatic reconnection.
- If a phone reports **Connection to host closed** when champion select opens, check that the Conduit build completed successfully and restart the local service from the management window. Visual Studio builds now regenerate Rift's bundle; older manually started services may still be using a stale bundle.
- If a phone reports **The connection closed unexpectedly** during pairing, scan the current QR code again after restarting the service. Pairing tokens belong to the running service and are refreshed by Conduit after a restart.
- If the page was already open during a web rebuild, reload it so the browser's service worker can pick up the new bundle.

Conduit opens a desktop management window on startup with server controls, the LAN address and QR, League/LCU status, connected-device controls, and troubleshooting guidance.

## Developing Mimic

Mimic is composed of three different components: **web**, **conduit** and **rift**. Please read the appropriate READMEs in the subdirectories for information on how to develop for the platform.

- [**Web**](/web) is the user interface presented to users. It uses Vue with Typescript and handles the actual controlling of the client.

- [**Conduit**](/conduit) is the Windows application that discovers the local League client and starts the LAN service. It is written in C# and uses WebSockets to connect to the LCU and mobile clients.

- [**Local service**](/rift) is a Node/Express application that serves the web interface and relays `Web <-> Conduit` connections on the LAN.

## License

Mimic and all of its components are released under the MIT license; see [LICENSE](LICENSE).
