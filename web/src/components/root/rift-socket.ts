import { getDeviceDescription, getDeviceID } from "@/util/device";
import { default as NodeRSAType } from "node-rsa";
import { Buffer } from "buffer";
import { createCipheriv, createDecipheriv } from "browserify-cipher";

/**
 * WebSocket wrapper that handles messaging with Conduit through the local service.
 */
export default class RiftSocket {
    private socket: WebSocket;

    // Params from the normal websocket.
    public onopen: () => void;
    public onmessage: (msg: MessageEvent) => void;
    public onclose: () => void;
    public onsession: (token: string) => void = () => {};
    public readyState = WebSocket.CONNECTING;

    // State for UI
    public state = RiftSocketState.CONNECTING;

    private connected = false;

    private secret: Uint8Array;

    /**
     * Connects with either the pairing token from a QR code, or the reconnect token
     * the local service gave this phone after the PC approved it.
     */
    constructor(private code: string, credentials: { pair?: string, session?: string }) {
        const wsProtocol = location.protocol === "https:" ? "wss:" : "ws:";
        const auth = credentials.pair ? "&pair=" + encodeURIComponent(credentials.pair) : "&session=" + encodeURIComponent(credentials.session || "");
        this.socket = new WebSocket(wsProtocol + "//" + location.host + "/mobile?code=" + encodeURIComponent(code) + auth);
        this.socket.onopen = this.handleOpen;
        this.socket.onmessage = this.handleMessage;
        this.socket.onclose = this.handleClose;
    }

    /** Closes the connection. */
    public close() {
        this.socket.close();
    }

    /**
     * Sends a LCU operation through the local service.
     */
    public async send(contents: string) {
        this.socket.send(JSON.stringify([RiftOpcode.SEND, this.encrypt(contents)]));
    }

    /**
     * Handles a completed connection with Rift.
     */
    private handleOpen = () => {
        // Request the public key for our target.
        this.socket.send(JSON.stringify([RiftOpcode.CONNECT, this.code]));
    };

    /**
     * Handles a wrapped message sent from Rift.
     */
    private handleMessage = (msg: MessageEvent) => {
        try {
            const [op, ...data] = JSON.parse(msg.data);

            if (op === RiftOpcode.CONNECT_PUBKEY) {
                const pubkey = data[0];

                // If we don't have a public key, show an error.
                if (!pubkey) {
                    this.state = RiftSocketState.FAILED_NO_DESKTOP;
                    return;
                }

                this.state = RiftSocketState.HANDSHAKING;
                this.sendIdentity(pubkey);
            } else if (op === RiftOpcode.SESSION) {
                if (typeof data[0] === "string") this.onsession(data[0]);
            } else if (op === RiftOpcode.RECEIVE) {
                this.handleMobileMessage(data[0]);
            }
        } catch (ignored) {
            // Ignore invalid message.
        }
    };

    /**
     * Handles the closing of the socket.
     */
    private handleClose = (ev: CloseEvent) => {
        this.readyState = WebSocket.CLOSED;
        this.state = RiftSocketState.DISCONNECTED;

        // Notify the wrapper.
        if (this.onclose !== null) this.onclose();
    };

    /**
     * Encrypts this device's identity with Conduit's public key and sends it for approval.
     */
    private async sendIdentity(pubkey: string) {
        // node-rsa is particularly big and we only need it here, so extract it into its own chunk
        // however, do prefetch it so that it'll be available as quickly as possible
        const NodeRSA: typeof NodeRSAType = <any>await import(/* webpackPrefetch: true */ /* webpackChunkName: "node-rsa" */ "node-rsa").then(x => x.default);
        const rsa = new NodeRSA();
        rsa.importKey(pubkey, "pkcs8-public-pem");

        // Include the device identity and display details for desktop approval.
        const { device, browser } = getDeviceDescription();
        this.secret = new Uint8Array(32);
        window.crypto.getRandomValues(this.secret);
        const identify = JSON.stringify({
            identity: getDeviceID(), secret: bufferToBase64(this.secret),
            device, browser
        });

        // Send the handshake to Conduit.
        this.socket.send(JSON.stringify([
            RiftOpcode.SEND,
            [MobileOpcode.SECRET, rsa.encrypt(identify, "base64", "utf8")]
        ]));
    }

    /**
     * Handles a raw message received from Conduit. Possibly decrypts the contents before passing it on
     * to the normal message handler.
     */
    private async handleMobileMessage(parts: any) {
        if (Array.isArray(parts) && parts[0] === MobileOpcode.SECRET_RESPONSE) {
            const succeeded = parts[1];

            if (!succeeded) {
                this.state = RiftSocketState.FAILED_DESKTOP_DENY;
                // Notify the wrapper.
                return;
            }

            // Handshake is done, we're "open" now.
            this.connected = true;
            this.readyState = WebSocket.OPEN;
            this.state = RiftSocketState.CONNECTED;
            this.onopen();
            return;
        }

        if (this.connected && this.onmessage !== null) {
            try { this.onmessage(<any>{ data: this.decrypt(parts) }); } catch (_) { this.socket.close(); }
        }
    }

    private encrypt(value: string): string {
        const iv = new Uint8Array(16); window.crypto.getRandomValues(iv);
        const cipher: any = createCipheriv("aes-256-cbc", Buffer.from(this.secret), Buffer.from(iv));
        const encrypted = Buffer.concat([cipher.update(Buffer.from(value, "utf8")), cipher.final()]);
        return Buffer.from(iv).toString("base64") + ":" + encrypted.toString("base64");
    }

    private decrypt(value: string): string {
        if (typeof value !== "string") throw new Error("Encrypted message expected");
        const parts = value.split(":"); if (parts.length !== 2) throw new Error("Invalid ciphertext");
        const decipher: any = createDecipheriv("aes-256-cbc", Buffer.from(this.secret), Buffer.from(parts[0], "base64"));
        return Buffer.concat([decipher.update(Buffer.from(parts[1], "base64")), decipher.final()]).toString("utf8");
    }
}

// Helper to convert the specified arraybuffer to a base64 string.
function bufferToBase64(buf: ArrayBuffer | Uint8Array) {
    return btoa(String.fromCharCode(...Array.from(new Uint8Array(buf))));
}

// Helper to convert the specified string into an ArrayBuffer.
function stringToBuffer(str: string) {
    const arr = new Uint8Array(str.length);
    for (let i = 0; i < arr.length; i++) arr[i] = str.charCodeAt(i);

    return arr.buffer;
}

export const enum RiftSocketState {
    // Connecting to Hub socket/requesting public key
    CONNECTING,

    // Failed to get a public key for the specified key, probably invalid or offline.
    FAILED_NO_DESKTOP,

    // The desktop denied our connection request.
    FAILED_DESKTOP_DENY,

    // Performing a handshake with Conduit, user may need to accept the connection
    HANDSHAKING,

    // Successfully connected to the local service
    CONNECTED,

    // The hub socket disconnected us.
    DISCONNECTED
}

const enum RiftOpcode {
    // Request local Conduit public key.
    CONNECT = 4,

    // Local service sends public key or null.
    CONNECT_PUBKEY = 5,

    // Send a message to our connected peer.
    SEND = 6,

    // Connected conduit sent a message to us.
    RECEIVE = 8,

    // Local service sends a reconnect token after the PC approved this phone.
    SESSION = 10
}

export const enum MobileOpcode {
    // Mobile -> Conduit, sends an encrypted device identity.
    SECRET = 1,

    // Conduit <- Mobile, sends desktop approval result.
    SECRET_RESPONSE = 2,

    // Mobile -> Conduit, request version
    VERSION = 3,

    // Conduit <- Mobile, send version
    VERSION_RESPONSE = 4,

    // Mobile -> Conduit, subscribe to LCU updates that match regex
    SUBSCRIBE = 5,

    // Mobile -> Conduit, unsibscribe to LCU updates that match regex
    UNSUBSCRIBE = 6,

    // Mobile -> Conduit, make LCU request
    REQUEST = 7,

    // Conduit -> Mobile, response of a previous request message.
    RESPONSE = 8,

    // Conduit -> Mobile, when any subscribed endpoint gets an update
    UPDATE = 9
}

declare global {
    interface Crypto {
        readonly subtle: SubtleCrypto;
        readonly webkitSubtle?: SubtleCrypto; // iOS 8 - 10.
    }
}
