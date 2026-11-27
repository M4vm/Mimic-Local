# Mimic Local Service

This service runs on the League PC. It serves the built phone interface, stores local Conduit pairing state in SQLite, and relays WebSocket messages between the phone and Conduit. Phone WebSocket upgrades require a random pairing token that expires after ten minutes. Device identity and a random AES-256 session key are encrypted to Conduit's public key; subsequent phone messages are encrypted end to end. The WebSocket Origin must match the serving host, and remote peers are limited to private, loopback, or link-local addresses. The local page is served over HTTP, so its HTML is not TLS protected. This service does not use Mimic accounts, JWT registration, remote session services, or a hosted Mimic backend.

Rift is built using [Node.js](https://nodejs.org) and [TypeScript](https://www.typescriptlang.org). The database is powered by SQLite.

## Development

You will need Node.js and Yarn. The web client must be built before starting the service.

Build the phone interface with `cd web && yarn install && yarn build`, then compile the service with `cd rift && yarn install && yarn bundle`. Starting Conduit launches `rift/dist/index.js` automatically. It binds to all interfaces, tries port `3000` first, and checks the next 100 ports when the selected port is occupied. Set `MIMIC_PORT` before launching Conduit to choose another starting port. The service advertises `_mimiclocal._tcp` and `_http._tcp` using mDNS; the Conduit Settings window shows the `.local` discovery URL, loopback URL, and LAN IP URLs. These refresh when network interfaces change. The service also exposes `GET /api/status`, which reports current IPv4 addresses and the active port. Multiple phones can connect at once through separate WebSocket sessions to the same Conduit and League client. On quit, Conduit asks the service to drain its WebSocket sessions and close cleanly. A process lock prevents a second service instance from starting.

During development, you can use `yarn watch` to automatically compile TypeScript files once they are edited. However, it is recommended to simply use `yarn start` to start the application, since this will also compile all TypeScript files into Javascript files.

`yarn bundle` compiles the service once without starting it.

## License

The Rift component of Mimic is released under the [MIT](https://github.com/molenzwiebel/Mimic/blob/master/LICENSE) license. See the index README for more info.
