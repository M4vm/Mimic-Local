> [!CAUTION]
> This open source version of Mimic is no longer maintained. Thanks for all the positive feedback over the years!

![Mimic Logo](assets/mimic-logo.png?raw=true)

[![Build Status](https://travis-ci.org/molenzwiebel/Mimic.svg?branch=master)](https://travis-ci.org/molenzwiebel/Mimic)
[![Discord](https://discordapp.com/api/guilds/249481856687407104/widget.png?style=shield)](https://discord.gg/bfxdsRC)

# :satellite: Mimic
The new League client. Except it's on your phone.

Mimic is a different UI for the new League client that renders on your phone as a webpage instead of an application on your computer. It allows you to go through the game setup flow (from lobby until the end of champ select) from the safety of your toilet seat.

This repository contains the source code for Mimic. [Looking for the page with features and downloads instead?](https://mimic.lol)

## Running Mimic on your LAN

The phone interface and pairing service run on the League PC. No Mimic account or hosted Mimic service is used.

1. Build the web interface: `cd web`, `yarn install`, then `yarn build`.
2. Build the service: `cd rift`, `yarn install`, then `yarn bundle`.
3. Start Conduit. It starts the local service automatically, then shows its status and LAN address in Settings.
4. Start League, then scan the QR code from a phone connected to the same local network. Approve the device on the PC when prompted.

The service tries port `3000` first and selects the next available port if needed. Set `MIMIC_PORT` before starting Conduit to choose a different starting port. Set `MIMIC_LOCAL_ROOT` if the built `web/dist` and `rift/dist` folders are outside the app's detected repository layout, or `MIMIC_NODE` if Node is not on `PATH`. The service binds to all interfaces, advertises `_mimiclocal._tcp` through mDNS, and the Settings window shows its `.local` name and every detected LAN URL. The QR opens the interface directly; it also includes the local pairing code once League is connected. If mDNS is unavailable, use any displayed LAN IP and port manually. Multiple phones can connect to the same pairing code and share the live League session. League's local API password and lockfile details remain inside Conduit on the PC and are not sent to the web client.

## Developing Mimic

Mimic is composed of three different components: **web**, **conduit** and **rift**. Please read the appropriate READMEs in the subdirectories for information on how to develop for the platform.

- [**Web**](/web) is the user interface presented to users. It uses Vue with Typescript and handles the actual controlling of the client.

- [**Conduit**](/conduit) is the Windows application that discovers the local League client and starts the LAN service. It is written in C# and uses WebSockets to connect to the LCU and mobile clients.

- [**Local service**](/rift) is a Node/Express application that serves the web interface and relays `Web <-> Conduit` connections on the LAN.

## License

Mimic and all of its components are released under the [MIT](https://github.com/molenzwiebel/Mimic/blob/master/LICENSE) license. Feel free to browse through the code as you like, and if you end up making any improvements or changes, please do not hesitate to make a pull request. :)
