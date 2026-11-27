# Mimic Local: Architecture Review and Migration Plan

## Review scope

This review covers the repository as cloned, before migration changes. The source tree has three runtime components: `web` (Vue 2 and TypeScript), `conduit` (a .NET Framework 4.6.1 WPF tray application), and `rift` (Node.js, Express, WebSockets, TypeScript, and SQLite). No original Mimic account login flow is present in the reviewed source. Device pairing is instead based on a six digit code issued by Rift.

## Existing architecture

```text
Phone browser (web)
  └─ WSS to rift.mimic.lol/mobile, enters six digit code
       └─ Rift verifies code and relays encrypted peer messages
            └─ WSS from Conduit to rift.mimic.lol/conduit
                 └─ Conduit reads local LeagueClientUx process credentials
                      └─ HTTPS + WSS to League Client Update (127.0.0.1)
```

### Web frontend

`web/src/main.ts` boots the Vue application. `web/src/components` contains the lobby, queue, invites, ready-check, and champion-select screens. The screens call a root-level LCU request/subscription abstraction in `root.ts`; it sends endpoint requests and subscriptions over the browser WebSocket wrapper in `rift-socket.ts`. Pairing UX lives in `socket-state.vue` and `code-entry.vue`. The browser does not call the LCU directly: it needs Conduit to bridge to it.

The browser connection is hardcoded to `wss://rift.mimic.lol/mobile`. It requests the Conduit's public key by code, establishes a random shared AES key using RSA, and encrypts subsequent messages end-to-end. The server relays the ciphertext. Conduit prompts the desktop user to approve unknown device identities and persists approvals locally. Existing pairing is not a user account system or authorization roles model; possession of the short code starts the pairing handshake, with desktop approval as the intended authorization gate.

### Windows Conduit

`conduit/Program.cs` defines the application and hardcodes `https://rift.mimic.lol` and its WSS endpoint. Startup and `ConnectionManager.cs` coordinate tray/UI state and retry behavior. `LeagueUtils.cs` locates `LeagueClientUx`, reads its command line for the local remoting port and auth token, and `LeagueConnection.cs` uses those credentials for local HTTPS requests and a WAMP WebSocket subscription to LCU events. `MobileConnectionHandler.cs` translates the web protocol to LCU requests and subscriptions. `HubConnectionHandler.cs` maintains the remote Rift socket and fans messages out to mobile peers.

`Persistence.cs` stores the Rift JWT, RSA identity keys, approved device identities, and startup preference under the user's AppData `Mimic` directory / Windows registry. The JWT and signing workflow identify a Conduit registration at Rift; they are not Riot authentication credentials. The LCU credential is discovered locally at runtime.

### Rift service

`rift/src/index.ts` starts an HTTP server on `PORT` or `51001`, creates the SQLite database, and requires `RIFT_JWT_SECRET`. `web.ts` provides `GET /`, `POST /register` (public key to signed JWT/code registration), and `GET /check?token=...` (token validity). `sockets.ts` upgrades `/conduit` and `/mobile`; it authenticates Conduit with a JWT, maps registered codes to online sockets, pairs mobile peers, and relays opaque encrypted payloads. `database.ts` holds the persistent `conduit_instances` mapping (six-digit code and public key) in `database.db` in the process working directory. There is no user profile store or account database.

### Endpoint and external service inventory

| Origin / endpoint | Caller | Purpose | Migration relevance |
|---|---|---|---|
| `https://rift.mimic.lol/register` | Conduit | Register public key, obtain JWT and code | Remove by replacing registration with local pairing/session setup |
| `wss://rift.mimic.lol/conduit` | Conduit | Keep desktop bridge reachable and relay mobile traffic | Replace with direct phone-to-host LAN WebSocket |
| `wss://rift.mimic.lol/mobile` | Web | Pair phone to Conduit using code | Replace with same-origin/local-host WebSocket and LAN pairing |
| Rift `GET /check` | Defined by service | Check registered JWT | Not observed in the primary runtime call sites; retire with hosted registration |
| `https://127.0.0.1:{port}` and `wss://127.0.0.1:{port}` | Conduit | LCU REST requests and event WebSocket | Preserve; this is the local League integration |
| `https://ddragon.leagueoflegends.com` | Web | Version list and champion/item/spell/profile assets/data | Optional external content dependency; bundle/cache or configure a local asset source for offline operation |
| `https://cdn.communitydragon.org` | Web | Champion splash art fallback | Optional external content dependency; bundle/cache or replace with local assets |

Other URLs in the tree are documentation, standards, source attribution, and build badges rather than runtime APIs. Current CORS is unrestricted in Rift, and Rift binds `0.0.0.0`; both should be reconsidered in the self-hosted threat model.

## Feature preservation

The Vue feature screens and their LCU endpoint logic can mostly remain. Conduit already provides the key platform capability: discover League's ephemeral local port/token, issue authenticated LCU requests, and forward event updates. Device approval and end-to-end encrypted payloads are reusable security concepts. The transport and pairing assumptions are the main architectural seam; Rift's public registration, code/JWT database, and Internet relay are not required for a single-PC LAN deployment.

## Proposed migration plan

1. **Define the local runtime boundary.** Make one local host process own static web hosting, LAN HTTP, WebSocket sessions, and pairing. Prefer reusing/extending the Node service if the supported target is Windows plus Node, or explicitly decide whether Conduit remains the only required install. Avoid two independent LAN listeners and document startup/port configuration.
2. **Replace hosted pairing and relay.** Add local registration/session semantics with high-entropy, short-lived pairing credentials (the existing six-digit code can be a display aid, not the sole secret). Phone connects to the PC's LAN address; the local service authenticates it and relays to the local LCU bridge. Keep desktop approval and encrypted session negotiation, and bind sessions to the specific local host.
3. **Serve the frontend locally.** Build Vue assets into the local service and serve them on the same origin as its WebSocket endpoint. Expose a configurable LAN bind address/port, show the LAN URL and pairing details in Conduit's UI, and provide clear firewall guidance. Preserve local-only access by default; do not add router port forwarding or public relay behavior.
4. **Preserve and harden LCU integration.** Keep process discovery and LCU request/event translation. Validate allowed paths/methods and message sizes, handle client restarts, and make the local service inaccessible from outside the LAN unless explicitly configured. Keep LCU credentials on the host and never send them to the phone.
5. **Make optional game content self-contained.** Identify all runtime Data Dragon and CommunityDragon reads, then choose bundled assets, a local cache with documented refresh, or an explicit optional online mode. Do not mistake these cosmetic/static data URLs for Mimic authentication dependencies.
6. **Retire obsolete cloud infrastructure after parity.** Once phone pairing, lobby flow, event updates, reconnects, and device approval work over LAN, remove Rift JWT/database/relay deployment and hosted URL constants, update setup docs, and then remove unused packages. Keep changes incremental so each old component's role is accounted for.
7. **Validate deployment and security.** Build each supported component; test from the host and a second LAN device; verify League close/restart and browser reconnect behavior; inspect network traffic to confirm no Mimic-host requests and no LCU credentials leave the PC. Confirm firewall behavior, origin policy, session expiry/revocation, and LAN trust assumptions.

## Open design decisions before implementation

- Whether the deployment should require the existing Windows Conduit app, or become a one-command Node-based host with a small native LCU adapter.
- Whether “fully self-hosted” means no third-party requests at runtime, including game artwork/version data. This plan assumes yes, while allowing an explicit optional update mechanism.
- Which LAN clients and network profiles to support (private Wi-Fi only, multiple subnets/VLANs, IPv4/IPv6), and whether pairing should use a QR code in addition to a manual code.

## Initial risk notes

The source is an old, unmaintained codebase (Vue 2, TypeScript 3, Node-era dependencies, .NET Framework 4.6.1). Compatibility and dependency updates should be assessed separately from transport migration to keep regressions diagnosable. Rift currently permits broad CORS and all-interface binding, while the phone interface controls matchmaking actions; the replacement needs deliberate LAN access controls rather than assuming the home network is trusted. The existing short pairing code has limited entropy and should not alone authorize a session.

## Migration progress: local authentication and service (2026-11-27)

- Removed the Mimic JWT signing and token validation endpoints. Conduit registers its RSA public key with the local service and stores only the local pairing code.
- The Node service now serves `web/dist` and accepts phone WebSockets on the same LAN origin. Conduit connects to the dynamically selected local port (3000 by default); the QR code points to the PC's IPv4 LAN address.
- Preserved the LCU integration: `LeagueUtils` still discovers the local client port and remoting token, and `LeagueConnection` still makes authenticated requests to `127.0.0.1`. Those credentials remain in Conduit and are never included in mobile messages.
- Preserved encrypted device identity and the desktop approval prompt. LAN application messages currently travel over plain `ws://` because browsers do not provide WebCrypto on an ordinary phone-to-PC HTTP origin. Keep the service on a trusted private network; adding a locally trusted TLS certificate is still needed to restore transport confidentiality.
- Data Dragon and CommunityDragon asset/data requests remain and are separate from Mimic authentication and session services. Removing those remaining online content lookups is a later self-hosting step.
- The migration is not complete until the local service, Conduit, and a second LAN device have been built and exercised together. No build or runtime verification was performed for this change.

## Migration progress: managed LAN server (2026-11-27)

- Conduit now starts the built Node service with the desktop app and requests a graceful drain on application shutdown. A Windows named mutex prevents duplicate Conduit instances; a PID lock prevents duplicate local service processes.
- The service binds to `0.0.0.0`, defaults to port `3000`, and searches the next 100 ports if occupied. `MIMIC_PORT` sets the starting port. It reports ready/stopped state and exposes `GET /api/status` with current IPv4 addresses.
- The Settings window shows server state, local loopback URL, LAN URL, and the pairing QR code. It refreshes the visible address as interfaces change; wildcard binding lets the server remain reachable as addresses change. The default port is 3000, with `MIMIC_PORT` as a configurable starting port and a 100-port fallback scan.
- The service currently requires the web UI and Node service to be built before Conduit can launch them. Set `MIMIC_LOCAL_ROOT` if the built files are outside the repository layout, and `MIMIC_NODE` if Node is not on `PATH`.
- No build or runtime verification was performed for this change.

## Migration progress: League detection (2026-11-27)

- Conduit now checks for `LeagueClientUx` continuously, reports install/process/API status in the tray and Settings, and retries the local API connection every two seconds.
- It locates and parses a League `lockfile` beside the discovered client executable, then falls back to `--app-port` and `--remoting-auth-token` process arguments when needed. The local port/token stay in the Windows backend process.
- The monitor detects client exit and changed process/port/token values, closes stale LCU/WebSocket sessions, and reconnects when League starts or restarts.
- No build or live League-client verification was performed for this change.

## Migration progress: LAN discovery and multiple phones (2026-11-27)

- The desktop Settings window can generate a QR as soon as the HTTP service is running. It opens the local interface even before a pairing code exists; once League registers, the QR includes the access code. The window also displays the `.local` discovery URL and all detected LAN IP/port URLs as a manual fallback.
- The Node service advertises `_mimiclocal._tcp` and `_http._tcp` over IPv4 mDNS/DNS-SD without an additional runtime package. Membership and announcements refresh as interfaces change. If multicast is unavailable, direct IP/port access remains available.
- The existing relay maps already support multiple independent mobile WebSocket peers per Conduit, and each peer receives its subscribed LCU updates. Pairing continues to use the same local access code and desktop approval; no separate phone app is needed.
- No build, QR scan, mDNS browse, or multi-phone runtime verification was performed for this change.
## LAN security implementation notes

Phone WebSocket upgrades require a short-lived random pairing token generated by the desktop process through a loopback-only control endpoint. The control endpoint requires a per-process secret passed only to the local service process. HTTP and WebSocket peers are filtered to loopback, private, or link-local address ranges; WebSocket Origin must match the Host. The token is included in the desktop-generated QR URL and is not stored in browser local storage. A device identity and random AES-256 key are encrypted to Conduit; subsequent mobile payloads are AES encrypted. The desktop Settings window lists connected devices and provides a disconnect action. LCU credentials remain in the desktop process.
