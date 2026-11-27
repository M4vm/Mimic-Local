# Mimic Local: Architecture Review and Migration Plan

## Review scope

This review covers the repository as cloned, before migration changes. The source tree has three runtime components: `web` (Vue 2 and TypeScript), `conduit` (a .NET Framework 4.6.1 WPF tray application), and `rift` (Node.js, Express, WebSockets, TypeScript, and SQLite). No original Mimic account login flow is present in the reviewed source. Device pairing is instead based on a six digit code issued by Rift.

## Existing architecture

```text
Phone browser (web)
  └─ same-origin WebSocket to the local LAN service, enters the code and temporary token
       └─ Rift verifies code and relays encrypted peer messages
            └─ loopback WebSocket from Conduit to the local service
                 └─ Conduit reads local LeagueClientUx process credentials
                      └─ HTTPS + WSS to League Client Update (127.0.0.1)
```

### Web frontend

`web/src/main.ts` boots the Vue application. `web/src/components` contains the lobby, queue, invites, ready-check, and champion-select screens. The screens call a root-level LCU request/subscription abstraction in `root.ts`; it sends endpoint requests and subscriptions over the browser WebSocket wrapper in `rift-socket.ts`. Pairing UX lives in `socket-state.vue` and `code-entry.vue`. The browser does not call the LCU directly: it needs Conduit to bridge to it.

Before the LAN migration, the browser connected to a hosted relay. It requested Conduit's public key by code, established a random shared AES key using RSA, and encrypted subsequent messages end-to-end. The relay handled the opaque ciphertext. Conduit prompted the desktop user to approve unknown device identities and persisted approvals locally. The current implementation uses the same approval model with a temporary LAN pairing token.

### Windows Conduit

`conduit/Program.cs` configures loopback endpoints for the local service. Startup and `ConnectionManager.cs` coordinate tray/UI state and retry behavior. `LeagueUtils.cs` locates `LeagueClientUx`, reads its lockfile for local connection details, and `LeagueConnection.cs` uses those credentials for local HTTPS requests and a WAMP WebSocket subscription to LCU events. `MobileConnectionHandler.cs` translates the web protocol to LCU requests and subscriptions. `HubConnectionHandler.cs` maintains the local service socket and fans messages out to mobile peers.

`Persistence.cs` stores the RSA identity keys, approved device identities, local pairing code, and startup preference under the user's AppData `Mimic` directory / Windows registry. LCU credentials are discovered locally at runtime and are not stored in the browser.

### Rift service

`rift/src/index.ts` starts the local HTTP server using `PORT` (default 3000), creates a local SQLite database, and serves the built web client. `web.ts` provides read-only status plus loopback/control-token protected local registration and temporary pairing-token routes. `sockets.ts` upgrades `/conduit` and `/mobile`, validates local Conduit registration and temporary phone pairing, and relays encrypted payloads. `database.ts` holds the local Conduit code/public-key mapping in `database.db` in the service directory. There is no user profile store or account database.

### Endpoint and external service inventory

| Origin / endpoint | Caller | Purpose | Migration relevance |
|---|---|---|---|
| Former hosted registration and relay | Conduit and web | Register desktop and relay mobile traffic | Removed; replaced by local HTTP and WebSocket endpoints |
| Former hosted token validation | Defined by service | Check registered token | Removed with hosted registration |
| `https://127.0.0.1:{port}` and `wss://127.0.0.1:{port}` | Conduit | LCU REST requests and event WebSocket | Preserve; this is the local League integration |
| League Client Update localhost APIs | Conduit | Authenticated local client requests, events, and game metadata/assets | Preserve as the only runtime data source |

Other external URLs in dependency lockfiles are package sources used during dependency installation. The built application does not call third-party services at runtime. CORS is disabled; the service binds to LAN interfaces but rejects non-private peers.

## Feature preservation

The Vue feature screens and their LCU endpoint logic can mostly remain. Conduit already provides the key platform capability: discover League's ephemeral local port/token, issue authenticated LCU requests, and forward event updates. Device approval and end-to-end encrypted payloads are reusable security concepts. The transport and pairing assumptions are the main architectural seam; Rift's public registration, code/JWT database, and Internet relay are not required for a single-PC LAN deployment.

## Proposed migration plan

1. **Define the local runtime boundary.** Make one local host process own static web hosting, LAN HTTP, WebSocket sessions, and pairing. Prefer reusing/extending the Node service if the supported target is Windows plus Node, or explicitly decide whether Conduit remains the only required install. Avoid two independent LAN listeners and document startup/port configuration.
2. **Replace hosted pairing and relay.** Add local registration/session semantics with high-entropy, short-lived pairing credentials (the existing six-digit code can be a display aid, not the sole secret). Phone connects to the PC's LAN address; the local service authenticates it and relays to the local LCU bridge. Keep desktop approval and encrypted session negotiation, and bind sessions to the specific local host.
3. **Serve the frontend locally.** Build Vue assets into the local service and serve them on the same origin as its WebSocket endpoint. Expose a configurable LAN bind address/port, show the LAN URL and pairing details in Conduit's UI, and provide clear firewall guidance. Preserve local-only access by default; do not add router port forwarding or public relay behavior.
4. **Preserve and harden LCU integration.** Keep process discovery and LCU request/event translation. Validate allowed paths/methods and message sizes, handle client restarts, and make the local service inaccessible from outside the LAN unless explicitly configured. Keep LCU credentials on the host and never send them to the phone.
5. **Keep game data local.** Read champion, summoner-spell, and rune metadata from the running League client's local asset API. Use packaged local artwork where available and local fallbacks otherwise.
6. **Retire obsolete cloud infrastructure after parity.** Once phone pairing, lobby flow, event updates, reconnects, and device approval work over LAN, remove Rift JWT/database/relay deployment and hosted URL constants, update setup docs, and then remove unused packages. Keep changes incremental so each old component's role is accounted for.
7. **Validate deployment and security.** Build each supported component; test from the host and a second LAN device; verify League close/restart and browser reconnect behavior; inspect network traffic to confirm no Mimic-host requests and no LCU credentials leave the PC. Confirm firewall behavior, origin policy, session expiry/revocation, and LAN trust assumptions.

## Open design decisions before implementation

- Whether the deployment should require the existing Windows Conduit app, or become a one-command Node-based host with a small native LCU adapter.
- Whether “fully self-hosted” means no third-party requests at runtime, including game artwork/version data. This plan assumes yes, while allowing an explicit optional update mechanism.
- Which LAN clients and network profiles to support (private Wi-Fi only, multiple subnets/VLANs, IPv4/IPv6), and whether pairing should use a QR code in addition to a manual code.

## Initial risk notes

The source is an old codebase (Vue 2, TypeScript 3, Node-era dependencies, .NET Framework 4.6.1). Compatibility updates should be assessed separately from transport migration. The LAN interface uses a temporary high-entropy token and desktop device approval; all-interface binding is constrained by source-address and origin checks.

## Migration progress: local authentication and service (2026-11-27)

- Removed the Mimic JWT signing and token validation endpoints. Conduit registers its RSA public key with the local service and stores only the local pairing code.
- The Node service now serves `web/dist` and accepts phone WebSockets on the same LAN origin. Conduit connects to the dynamically selected local port (3000 by default); the QR code points to the PC's IPv4 LAN address.
- Preserved the LCU integration: `LeagueUtils` still discovers the local client port and remoting token, and `LeagueConnection` still makes authenticated requests to `127.0.0.1`. Those credentials remain in Conduit and are never included in mobile messages.
- Preserved encrypted device identity and desktop approval. Mobile messages use the negotiated AES session key. The LAN page itself remains HTTP; the bridge rejects non-private peers and restricts WebSocket origins.
- As of the offline-dependency migration, game metadata comes from League's local asset API and artwork uses local fallbacks. No third-party runtime API is required by the web client.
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

## Offline dependency migration (2026-11-27)

- Removed runtime requests to hosted game-data, art, icon-font, stylesheet, font, and analytics services. Champion, summoner-spell, and rune metadata now comes from the local League client asset API; decorative images use a bundled local fallback.
- Removed the original project website and community links from app flows. Source links point to the fork; license notices use the checked-in license.
- The `MIMIC_PORT`, `MIMIC_LOCAL_ROOT`, and `MIMIC_NODE` values remain supported local install overrides. `MIMIC_CONTROL_TOKEN` is generated per launch and passed only to the local service process. `PORT`, `NODE_ENV`, and `BASE_URL` remain build/runtime integration settings.
- Package-manager lockfiles still name package registry URLs for initial dependency installation. They are not runtime connections; after dependencies and build output are present, the application core runs offline.
