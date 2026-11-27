> [!CAUTION]
> This open source version of Mimic is no longer maintained. Thanks for all the positive feedback over the years!

![Mimic Logo](assets/mimic-logo.png?raw=true)

# :satellite: Mimic
The new League client. Except it's on your phone.

Mimic is a different UI for the new League client that renders on your phone as a webpage instead of an application on your computer. It allows you to go through the game setup flow (from lobby until the end of champ select) from the safety of your toilet seat.

This fork contains the source code for Mimic Local.

## Running Mimic on your LAN

The phone interface and pairing service run on the League PC. No Mimic account or hosted Mimic service is used.

1. Build the web interface: `cd web`, `yarn install`, then `yarn build`.
2. Install the local service dependencies: `cd rift`, then `yarn install`.
3. Build Conduit in Visual Studio. Its build automatically bundles Rift so the running service uses the latest WebSocket code.
4. Start Conduit. It starts the local service automatically, then shows its status and LAN address in Settings.
5. Start League, then scan the QR code from a phone connected to the same local network. Approve the device on the PC when prompted.

The service tries port `3000` first and selects the next available port if needed. Set `MIMIC_PORT` before starting Conduit to choose a different starting port. `MIMIC_LOCAL_ROOT` and `MIMIC_NODE` are optional install-layout overrides. The service advertises `_mimiclocal._tcp` through mDNS; Settings shows the `.local` name and detected LAN URLs. Scan the QR or use the displayed address, six digit code, and expiring pairing token. Multiple phones can connect to the same League session. League's local API password and lockfile details stay in Conduit on the PC. After dependencies are installed and the web app is built, core pairing and League controls work without internet. Champion and rune metadata is read from the running League client's local asset API; remote champion artwork is replaced with a local fallback.

Conduit opens a desktop management window on startup with server controls, the LAN address and QR, League/LCU status, connected-device controls, and troubleshooting guidance.

## Developing Mimic

Mimic is composed of three different components: **web**, **conduit** and **rift**. Please read the appropriate READMEs in the subdirectories for information on how to develop for the platform.

- [**Web**](/web) is the user interface presented to users. It uses Vue with Typescript and handles the actual controlling of the client.

- [**Conduit**](/conduit) is the Windows application that discovers the local League client and starts the LAN service. It is written in C# and uses WebSockets to connect to the LCU and mobile clients.

- [**Local service**](/rift) is a Node/Express application that serves the web interface and relays `Web <-> Conduit` connections on the LAN.

## License

Mimic and all of its components are released under the MIT license; see [LICENSE](LICENSE).
