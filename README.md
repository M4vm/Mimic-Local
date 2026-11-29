<p align="center"><img src="assets/mimic-local-logo.png" alt="Mimic Local" width="560"></p>

Control your League of Legends client from your phone: create lobbies, queue, accept matches and go through champion select without sitting at your PC.

Everything runs on your own PC and Wi-Fi. There is no account and no cloud service, and your League login never leaves the PC. This is a fork of [Mimic](https://github.com/molenzwiebel/Mimic), changed to run fully locally and updated with some qol features.

## What you can do from your phone

- **Lobby:** create a lobby, pick roles, invite friends, and start or cancel queue
- **Invites and ready check:** accept or decline lobby invites and the ready check
- **Champion select:** search, hover, pick and ban champions, choose and edit rune pages, pick summoner spells and skins, and reroll or swap from the ARAM bench

## Download

1. Download the latest `Mimic-Local-<version>.zip` from [Releases](https://github.com/M4vm/Mimic-Local/releases).
2. Unzip it somewhere you can write to, such as `Documents\Mimic-Local`. Program Files won't work, because Mimic keeps its server data in that folder.
3. Run `Conduit.exe`.

Node.js is included in the zip, so there is nothing else to install. You only need Windows 10 or 11 with League of Legends.

## Building from source

### Requirements

- [Node.js](https://nodejs.org) (tested with 24) and [Yarn 1.x](https://classic.yarnpkg.com)
- Visual Studio 2022 with the **.NET desktop development** workload and the **.NET Framework 4.6.1** targeting pack

### Setup

1. Build the phone interface. The `NODE_OPTIONS` line is needed on Node 17 and newer:

   ```powershell
   cd web
   yarn install
   $env:NODE_OPTIONS = "--openssl-legacy-provider"
   yarn build
   ```

2. Install the local server's dependencies:

   ```powershell
   cd ..\rift
   yarn install
   ```

3. Open `conduit\Conduit.sln` in Visual Studio and build the **Release** configuration. This also compiles the local server.

4. Run `conduit\bin\Release\Conduit.exe`.

### Making a release

```powershell
.\scripts\release.ps1
```

This builds everything, then packages only what's needed to run, with `node.exe` from this PC, into `release\Mimic-Local-<version>.zip`. Upload that zip to a new GitHub release. The database driver is compiled for the installed Node.js, so the bundled `node.exe` must be the same major version. Running the script with `-NodeVersion` downloads a matching official build instead.

## Connecting your phone

1. Start Mimic (`Conduit.exe`) and League of Legends.
2. Scan the QR code in the Mimic window with your phone's camera. The phone must be on the same Wi-Fi as the PC.
3. Approve the phone on the PC. Approved phones are remembered.

The QR code renews itself every 10 minutes, and phones that are already connected stay connected. Several phones can control the same League client at once.

## The Mimic app

- **Main window:** server status, the QR code, Start/Stop, and a Debug button. Closing it quits Mimic.
- **Debug window:** status of the server, League and the phone connection, the addresses phones can use, connected and approved devices, a live log, and settings like launching with Windows.
- **Tray icon:** reopen the main or debug window, or quit.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| The page won't load on the phone | Make sure the phone is on the same Wi-Fi as the PC and not on a guest network. Allow Node.js through Windows Firewall for private networks. You can also type the phone address from the Debug window into the browser. |
| Stuck on "Waiting for League" | Open League and wait for the client. If League runs as administrator, run Mimic as administrator too. |
| "Couldn't start the server" | Check that steps 1 to 3 of the setup finished and Node.js is installed. The log in the Debug window shows the exact error. |
| The phone shows an old version after a rebuild | Reload the page, sometimes twice, because the browser caches the app. |
| "The connection closed unexpectedly" while pairing | The QR link expired or the server restarted. Scan the current QR code again. |

## Configuration

Optional environment variables, set before starting Mimic:

| Variable | Purpose |
| --- | --- |
| `MIMIC_PORT` | Starting port for the local server (default `3000`; the next free port is used if it is taken) |
| `MIMIC_NODE` | Path to `node.exe` if it is not on `PATH` |
| `MIMIC_LOCAL_ROOT` | Folder containing `web\dist` and `rift\dist`, if Mimic is run from somewhere else |

Mimic keeps its data in `%APPDATA%\Mimic` (log, keys, approved devices) and caches League images in `%LOCALAPPDATA%\Mimic\AssetCache`.

## Privacy and security

- League's login details stay on the PC. Phones only talk to Mimic, never to League directly.
- Messages between your phone and the PC are encrypted end to end, and each new phone has to be approved on the PC.
- The local server only accepts connections from private network addresses.
- After setup, Mimic does not need an internet connection.

## Project layout

| Folder | What it is |
| --- | --- |
| [`web`](web) | The phone interface (Vue and TypeScript) |
| [`rift`](rift) | The local server (Node.js) that serves the phone interface and relays messages between the phone and Conduit |
| [`conduit`](conduit) | The Windows app (C# / WPF) that finds League, runs the local server and connects phones to the League client |

[docs/architecture-and-migration-plan.md](docs/architecture-and-migration-plan.md) describes how the pieces fit together in more detail.

## License

MIT, see [LICENSE](LICENSE).
