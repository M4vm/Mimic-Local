# Mimic Local Service

This service runs on the League PC. It serves the built phone interface, stores local Conduit pairing state in SQLite, and relays WebSocket messages between the phone and Conduit. Device identity is encrypted to Conduit's public key and desktop approval is retained. LAN session traffic is not TLS-encrypted; keep this service on a trusted private network. It does not use Mimic accounts, JWT registration, remote session services, or a hosted Mimic backend.

Rift is built using [Node.js](https://nodejs.org) and [TypeScript](https://www.typescriptlang.org). The database is powered by SQLite.

## Development

You will need Node.js and Yarn. The web client must be built before starting the service.

Build the phone interface with `cd web && yarn install && yarn build`. Then start this service with `cd rift && yarn install && yarn start`. It listens on port `51001` on all interfaces; open `http://<PC-LAN-address>:51001/` from a phone on the same network. Conduit connects to `127.0.0.1:51001` and retains the League client's local credentials only on the PC.

During development, you can use `yarn watch` to automatically compile TypeScript files once they are edited. However, it is recommended to simply use `yarn start` to start the application, since this will also compile all TypeScript files into Javascript files.

`yarn bundle` compiles the service once without starting it.

## License

The Rift component of Mimic is released under the [MIT](https://github.com/molenzwiebel/Mimic/blob/master/LICENSE) license. See the index README for more info.
