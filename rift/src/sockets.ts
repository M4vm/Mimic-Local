import { Server as WebSocketServer, VerifyClientCallbackAsync } from "ws";
import WebSocket = require("ws");
import * as url from "url";
import * as db from "./database";
import * as uuid from "uuid";
import { Socket } from "net";
import { IncomingMessage } from "http";
import { URL } from "url";
import { RiftOpcode } from "./types";
import * as pairing from "./pairing";
import * as sessions from "./sessions";
import * as os from "os";

const MAX_CONDUIT_PAYLOAD = 8 * 1024 * 1024;
const MAX_MOBILE_PAYLOAD = 1024 * 1024;

// MobileOpcode.SECRET_RESPONSE: Conduit's plain [2, approved] answer to a phone's handshake.
const MOBILE_SECRET_RESPONSE = 2;

/**
 * Represents a single mobile connection to a specific Conduit instance. The
 * UUID identifies the request within Conduit so it can differentiate between
 * different clients connected at the same time.
 */
interface MobileConnection {
    uuid: string;
    socket: WebSocket;

    // The reconnect token this phone holds, or null if it used a QR pairing token and is not approved yet.
    session: string | null;

    // The Conduit code the phone connected to.
    code: string;
}

/**
 * Wrapper class that manages the two websocket servers for mobile and conduit clients.
 */
export default class WebSocketManager {
    private mobileServer: WebSocketServer;
    private conduitServer: WebSocketServer;

    private conduitConnections = new Map<string, WebSocket>();
    private conduitToMobileMap = new Map<WebSocket, MobileConnection[]>();
    private mobileToConduitMap = new Map<WebSocket, MobileConnection>();

    constructor() {
        this.mobileServer = new WebSocketServer({ noServer: true, maxPayload: MAX_MOBILE_PAYLOAD, verifyClient: this.verifyMobileClient });
        this.mobileServer.on("connection", this.handleMobileConnection);

        this.conduitServer = new WebSocketServer({
            noServer: true,
            maxPayload: MAX_CONDUIT_PAYLOAD,
            verifyClient: this.verifyConduitClient
        });
        this.conduitServer.on("connection", this.handleConduitConnection);

        setInterval(() => {
            // Every 10 seconds, ping our connected clients to stay connected.
            this.mobileServer.clients.forEach(c => {
                if (c.readyState === WebSocket.OPEN) c.ping();
            });

            this.conduitServer.clients.forEach(c => {
                if (c.readyState === WebSocket.OPEN) c.ping();
            });
        }, 10000);
    }

    /** Closes every peer before the HTTP server performs a graceful shutdown. */
    public close() {
        this.mobileServer.clients.forEach(client => client.close());
        this.conduitServer.clients.forEach(client => client.close());
        this.mobileServer.close();
        this.conduitServer.close();
    }

    /**
     * Handles a on("upgrade") from a HTTP(s) server to select which websocket
     * server should handle the specified request. If an invalid path is given,
     * the socket is just terminated.
     */
    public handleUpgradeRequest = async (request: IncomingMessage, socket: Socket, head: Buffer) => {
        if (!request.url) return socket.destroy();
        if (!this.isPrivatePeer(request)) return socket.destroy();
        const origin = request.headers.origin;
        const host = request.headers.host;
        if (typeof origin !== "string" || typeof host !== "string") return socket.destroy();
        try {
            const parsedOrigin = new URL(origin);
            if (parsedOrigin.host !== host || parsedOrigin.protocol !== "http:" || !this.isAllowedHost(host)) return socket.destroy();
        } catch (_) { return socket.destroy(); }
        const pathname = new URL(request.url, "http://localhost").pathname;

        if (pathname === "/conduit") {
            this.conduitServer.handleUpgrade(request, socket, head, ws => {
                this.conduitServer.emit('connection', ws, request);
            });
        } else if (pathname === "/mobile") {
            this.mobileServer.handleUpgrade(request, socket, head, ws => {
                this.mobileServer.emit('connection', ws, request);
            });
        } else {
            console.log("[-] Received upgrade request for invalid URL: " + request.url);
            socket.destroy();
        }
    };

    private isAllowedHost(host: string): boolean {
        const hostname = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
        if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1") return true;
        const interfaces = os.networkInterfaces();
        for (const name of Object.keys(interfaces)) {
            for (const address of interfaces[name] || []) if (address.address.toLowerCase() === hostname) return true;
        }
        const localName = os.hostname().toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "").substring(0, 55);
        return hostname === (localName || "mimic-local") + ".local";
    }

    private isPrivatePeer(request: IncomingMessage): boolean {
        const address = (request.socket.remoteAddress || "").replace(/^::ffff:/, "");
        if (address === "::1" || /^(fc|fd|fe80:)/i.test(address)) return true;
        const parts = address.split(".").map(Number);
        if (parts.length !== 4 || parts.some(x => !Number.isInteger(x) || x < 0 || x > 255)) return false;
        return parts[0] === 10 || parts[0] === 127 || parts[0] === 169 && parts[1] === 254
            || parts[0] === 192 && parts[1] === 168
            || parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31;
    }

    private verifyMobileClient: VerifyClientCallbackAsync = (info, cb) => {
        try {
            const requestUrl = new URL("http://localhost" + info.req.url!);
            const code = requestUrl.searchParams.get("code") || "";
            const token = requestUrl.searchParams.get("pair") || "";
            const session = requestUrl.searchParams.get("session") || "";
            if (!/^\d{6}$/.test(code)) return cb(false, 401, "Pairing required");

            // A fresh QR pairing token, or a reconnect token from an earlier approved connection.
            if (token && pairing.validate(code, token)) {
                info.req.session = null;
            } else if (session && sessions.validate(code, session)) {
                info.req.session = session;
            } else {
                return cb(false, 401, "Pairing required");
            }

            info.req.code = code;
            cb(true);
        } catch (_) { cb(false, 400, "Invalid request"); }
    };

    /**
     * Ensures that a Conduit client connecting to this local service has a valid
     * registered code and matching public key.
     */
    private verifyConduitClient: VerifyClientCallbackAsync = async (info, cb) => {
        try {
            // The URL constructor needs a full URL, but we only get a relative one.
            // Since we don't care about anything but the query params anyway, we can use
            // any URL here, since we won't read it back.
            const url = new URL("https://foo.com" + info.req.url!);
            
            // Conduit authenticates to this local service using the registered code and key.
            // This replaces hosted JWT registration; it is never sent to a third party.
            const code = url.searchParams.get("code");
            const pubkey = <string>info.req.headers["public-key"] || url.searchParams.get("publicKey");
            if (!code || !pubkey) return cb(false, 401, "Unauthorized");

            const isValidCode = await db.potentiallyUpdate(code, pubkey);
            if (!isValidCode) return cb(false, 401, "Unauthorized");

            // Everything is good, allow the connection.
            info.req.code = code;
            cb(true);
        } catch (e) {
            console.log("[-] Disconnected Conduit due to failed handshake: " + e);
            cb(false, 400, "Invalid Request");
        }
    };

    /**
     * Handles a new incoming connection to the conduit endpoint. Checks that the
     * connection is not a dupe and registers it locally. This is only called after
     * local code and public-key validation.
     */
    private handleConduitConnection = async (ws: WebSocket, request: IncomingMessage) => {
        const code = request.code;
        if (!code) return;
        ws.on("error", error => console.warn("[-] Conduit WebSocket error: " + error.message));
        console.log("[+] Got a new Conduit connection from " + code);

        // If there was a previous connection, close it.
        if (this.conduitConnections.has(code)) {
            this.conduitConnections.get(code)!.close();
        }

        this.conduitConnections.set(code, ws);
        this.conduitToMobileMap.set(ws, []);

        ws.on("close", () => {
            // Close all mobile sockets connected to this conduit client.
            for (const { socket } of this.conduitToMobileMap.get(ws)!) {
                socket.close();
            }

            console.log("[+] Conduit host " + code + " disconnected.");
            this.conduitConnections.delete(code);
            this.conduitToMobileMap.delete(ws);
        });

        ws.on("message", this.handleConduitMessage(ws));
    };

    /**
     * Handles a websocket message sent by a Conduit instance to Rift.
     */
    private handleConduitMessage = (ws: WebSocket) => async (msg: string) => {
        try {
            if (Buffer.byteLength(msg) > MAX_CONDUIT_PAYLOAD) throw new Error("Message too large");
            const parsed = JSON.parse(msg);
            if (!Array.isArray(parsed) || parsed.length < 1 || typeof parsed[0] !== "number") throw new Error("Invalid message");
            const [op, ...args] = parsed;

            if (op === RiftOpcode.REPLY) {
                const [peer, message] = args;
                const entry = this.conduitToMobileMap.get(ws)!.find(x => x.uuid === peer);

                // Conduit may be lagging behind and still trying to reply to an already disconnected
                // peer. Don't be too harsh and just ignore the message instead of immediately disconnecting.
                if (!entry) return;

                // Conduit's approval answer is the one unencrypted reply. An approved phone gets a
                // reconnect token so reloading the page does not need a new QR scan; a denied one
                // loses the token it came with.
                if (Array.isArray(message) && message[0] === MOBILE_SECRET_RESPONSE) {
                    if (message[1] === true && !entry.session) {
                        entry.session = sessions.issue(entry.code);
                        entry.socket.send(JSON.stringify([RiftOpcode.SESSION, entry.session]));
                    } else if (message[1] !== true && entry.session) {
                        sessions.revoke(entry.session);
                        entry.session = null;
                    }
                }

                entry.socket.send(JSON.stringify([RiftOpcode.RECEIVE, message]));
            } else if (op === RiftOpcode.DISCONNECT) {
                const peer = args[0];
                const entry = this.conduitToMobileMap.get(ws)!.find(x => x.uuid === peer);
                if (entry) entry.socket.close(4001, "Disconnected by desktop");
            } else {
                // Just disconnect them.
                throw new Error("Conduit sent invalid opcode.");
            }
        } catch (e) {
            console.log("[-] Error handling conduit message: " + e.message);
            console.log(e);
            ws.close();
        }
    };

    /**
     * Handles a new incoming connection to the mobile endpoint. Only really hooks up
     * event handlers.
     */
    private handleMobileConnection = async (ws: WebSocket, request: IncomingMessage) => {
        ws.on("error", error => console.warn("[-] Mobile WebSocket error: " + error.message));
        console.log("[+] Got a new mobile connection.");

        // If we were connected to a conduit instance, send it a message that we closed.
        ws.on("close", () => {
            if (!this.mobileToConduitMap.has(ws)) return;

            const { uuid, socket } = this.mobileToConduitMap.get(ws)!;
            this.mobileToConduitMap.delete(ws);

            const conduitPeers = this.conduitToMobileMap.get(socket);
            if (conduitPeers && uuid) {
                conduitPeers.splice(conduitPeers.findIndex(x => x.uuid === uuid), 1);
            }

            if (socket.readyState === WebSocket.OPEN && uuid) {
                console.log("[+] Peer connected as " + uuid + " closed.");
                socket.send(JSON.stringify([RiftOpcode.CLOSE, uuid]));
            }
        });

        ws.on("message", this.handleMobileMessage(ws, request));
    };

    /**
     * Handles a message sent by a mobile peer to Rift.
     */
    private handleMobileMessage = (ws: WebSocket, request: IncomingMessage) => async (msg: string) => {
        try {
            if (Buffer.byteLength(msg) > 256 * 1024) throw new Error("Message too large");
            const parsed = JSON.parse(msg);
            if (!Array.isArray(parsed) || parsed.length < 1 || typeof parsed[0] !== "number") throw new Error("Invalid message");
            const [op, ...args] = parsed;

            if (op === RiftOpcode.CONNECT) {
                // If this client is trying to connect while already connected, close.
                if (this.mobileToConduitMap.has(ws)) return ws.close();

                const [code] = args;
                if (code !== request.code) return ws.close();
                const done = (result: string | null) => ws.send(JSON.stringify([RiftOpcode.CONNECT_PUBKEY, result]));

                // Look up public key, send null if it doesn't exist.
                const pubkey = await db.lookup(code);
                if (!pubkey) return done(null);

                // Look up the conduit connection, send null if conduit is not connected.
                const conduit = this.conduitConnections.get(code);
                if (!conduit) return done(null);

                // Generate a random connection ID.
                const connectionID = uuid.v4();

                let conns = this.conduitToMobileMap.get(conduit);
                if (!conns) this.conduitToMobileMap.set(conduit, conns = []);

                const connection: MobileConnection = { socket: ws, uuid: connectionID, session: request.session, code };
                conns.push(connection);
                this.mobileToConduitMap.set(ws, { ...connection, socket: conduit });
                console.log("[+] Peer connected to " + code + " as " + connectionID);

                // Send the public key to client, inform conduit of new connection.
                conduit.send(JSON.stringify([RiftOpcode.OPEN, connectionID]));
                return done(pubkey.public_key);
            } else if (op === RiftOpcode.SEND) {
                // Abort if not connected.
                const peerDetails = this.mobileToConduitMap.get(ws);
                if (!peerDetails) return ws.close();

                peerDetails.socket.send(JSON.stringify([RiftOpcode.MSG, peerDetails.uuid, args[0]]));
            } else {
                // Just disconnect them.
                throw new Error("Mobile sent invalid opcode.");
            }
        } catch (e) {
            console.log("[-] Error handling mobile message: " + e.message);
            console.log(e);
            ws.close();
        }
    };
}
