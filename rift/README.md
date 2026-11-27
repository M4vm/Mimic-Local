# Mimic Local Service

This service runs on the League PC. It serves the built phone interface, stores local Conduit pairing state in SQLite, and relays WebSocket messages between the phone and Conduit. Device identity is encrypted to Conduit's public key and desktop approval is retained. LAN session traffic is not TLS-encrypted; keep this service on a trusted private network. It does not use Mimic accounts, JWT registration, remote session services, or a hosted Mimic backend.

Rift is built using [Node.js](https://nodejs.org) and [TypeScript](https://www.typescriptlang.org). The database is powered by SQLite.

## Development

You will need Node.js and Yarn. The web client must be built before starting the service.

Build the phone interface with `cd web && yarn install && yarn build`, then compile the service with `cd rift && yarn install && yarn bundle`. Starting Conduit launches `rift/dist/index.js` automatically. It binds to all interfaces, tries port `3000` first, and checks the next 100 ports when the selected port is occupied. Set `MIMIC_PORT` before launching Conduit to choose another starting port. The Conduit Settings window shows the current status, `127.0.0.1` URL, and LAN address; these refresh when network interfaces change. The service also exposes `GET /api/status`, which reports current IPv4 addresses and the active port. Conduit connects over loopback, and League's local credentials remain only on the PC. On quit, Conduit asks the service to drain its WebSocket sessions and close cleanly. A process lock prevents a second service instance from starting.

During development, you can use `yarn watch` to automatically compile TypeScript files once they are edited. However, it is recommended to simply use `yarn start` to start the application, since this will also compile all TypeScript files into Javascript files.

`yarn bundle` compiles the service once without starting it.

## License

The Rift component of Mimic is released under the [MIT](https://github.com/molenzwiebel/Mimic/blob/master/LICENSE) license. See the index README for more info.
