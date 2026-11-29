import Vue from "vue";
import Component from "vue-class-component";

import SocketState from "./socket-state.vue";
import Lobby from "../lobby/lobby.vue";
import Queue from "../queue/queue.vue";
import ReadyCheck from "../ready-check/ready-check.vue";
import ChampSelect from "../champ-select/champ-select.vue";
import Invites from "../invites/invites.vue";
import Version from "../../util/version";
import RiftSocket, { MobileOpcode, RiftSocketState } from "./rift-socket";
import { getSavedSession, saveSession, clearSession } from "@/util/device";
import { getCachedAsset, saveCachedAsset } from "@/util/asset-cache";

// Represents a result from the LCU api.
export interface Result {
    // Status code of the API call.
    status: number;
    // Parsed JSON of the response body.
    content: any;
}

// Type 1: an observed path changed. Format: [1, path_that_changed, new_status, new_content]
// Type 2: a request was completed. Format: [2, request_id, status, response]
// Type 3: a response to an info request. Format: [3, conduit_version, machine_name]
type WebsocketMessage = [1, string, number, any] | [2, number, number, any] | [3, string, string];

// How long a request may wait for its answer before it resolves with status 0.
const REQUEST_TIMEOUT_MS = 20000;
// How long the connection check after the phone wakes up waits before reconnecting.
const CONNECTION_CHECK_MS = 4000;

@Component({
    components: {
        lobby: Lobby,
        queue: Queue,
        readyCheck: ReadyCheck,
        champSelect: ChampSelect,
        invites: Invites,
        socketState: SocketState
    }
})
export default class Root extends Vue {
    connected = false;
    socket: RiftSocket | null = null;
    peerVersion: Version = <any>null; // null is required to allow vue to observe
    notifications: string[] = [];

    connecting = false;

    // Automatic reconnects after a dropped connection, e.g. when the phone locked or the browser was in the background.
    private reconnectCode: string | null = null;
    private reconnectAttempts = 0;
    private reconnectTimer: any = null;
    // The Conduit code of the current connection, and whether a connection check is running.
    private socketCode = "";
    // Set while checking that the connection still answers; called when the answer arrives.
    private connectionCheck: (() => void) | null = null;

    idCounter = 0;
    observers: { matcher: RegExp, handler: (res: Result) => void }[] = [];
    requests: { [key: number]: Function } = {};

    // League images loaded through Conduit as data URLs, shared by every screen.
    assetImages: { [path: string]: string } = {};
    // Non-reactive loading state (assigned in created()). Images are large and the phone has to
    // decrypt each one, so only a few load at a time to keep pick/hover replies from queueing behind them.
    private assetImageRequests!: { [path: string]: boolean };
    private assetQueue!: string[];
    private assetActive!: number;

    created() {
        this.assetImageRequests = {};
        this.assetQueue = [];
        this.assetActive = 0;
    }

    /**
     * @returns the data URL for a local League image (e.g. /lol-game-data/assets/...png), or "" while
     * it loads or if the path is not an allowed image. LCU credentials stay on the PC.
     */
    getAssetImage(path: string): string {
        if (!path || !/^\/lol-game-data\/assets\/[a-zA-Z0-9_./-]+\.(png|jpe?g|webp)$/i.test(path) || path.indexOf("..") !== -1) return "";
        if (!this.assetImages[path] && !this.assetImageRequests[path]) {
            this.assetImageRequests[path] = true;
            // Use the copy saved on this phone if there is one; otherwise load it from the PC.
            // Both happen after this getter returns, so nothing starts while a component is rendering.
            getCachedAsset(path).then(saved => {
                if (saved) {
                    Vue.set(this.assetImages, path, saved);
                    delete this.assetImageRequests[path];
                } else {
                    this.assetQueue.push(path);
                    this.pumpAssetQueue();
                }
            });
        }
        return this.assetImages[path] || "";
    }

    private pumpAssetQueue() {
        while (this.assetActive < 4 && this.assetQueue.length > 0 && this.socket) {
            const path = this.assetQueue.shift()!;
            this.assetActive++;
            this.request(path).then(result => {
                if (result.status === 200 && typeof result.content === "string" && result.content.indexOf("data:image/") === 0) {
                    Vue.set(this.assetImages, path, result.content);
                    saveCachedAsset(path, result.content);
                }
            }).catch(() => undefined).then(() => {
                delete this.assetImageRequests[path];
                this.assetActive--;
                this.pumpAssetQueue();
            });
        }
    }

    mounted() {
        // Phones drop the connection while the browser is in the background; pick it up again on return.
        // A connection can also die silently while the phone sleeps, so check that it still answers.
        const resume = () => {
            if (document.visibilityState !== "visible") return;
            if (!this.socket && this.reconnectCode) this.scheduleReconnect(true);
            else if (this.socket && this.connected) this.checkConnection();
        };
        document.addEventListener("visibilitychange", resume);
        window.addEventListener("online", resume);

        setTimeout(() => {
            // Check if this device has a notch (currently only iPhone X+) and is running
            // standalone. If yes, add a class to the body for others to react on.
            const isStandalone = !!((<any>navigator).standalone || window.matchMedia('(display-mode: standalone)').matches);
            if (!isStandalone) return;

            const div = document.createElement("div");

            // iOS 11.2+ uses env, earlier versions use constant.
            div.style.paddingBottom = CSS.supports("padding-top: env(safe-area-inset-top)") ? "env(safe-area-inset-top)" : "constant(safe-area-inset-top)";
            document.body.appendChild(div);

            const calculatedPadding = parseInt(window.getComputedStyle(div).paddingBottom!, 10);
            document.body.removeChild(div);

            // No padding means that there's no notch (or no support)
            if (calculatedPadding <= 0) {
                return;
            }

            document.body.classList.add("has-notch");
        }, 500);

        // Add a class to the body if we're on iOS. We use it to selectively turn off some things.
        const iOS = /(iPad|iPhone|iPod)/g.test(navigator.userAgent);
        if (iOS) {
            document.body.classList.add("is-ios");
        }
    }

    /**
     * @returns the most recent notification, if there is one
     */
    get notification() {
        return this.notifications[0];
    }

    /**
     * Starts observing the specified url. The handler will be called
     * whenever the endpoints contents or HTTP status change. Only a single
     * instance can observe the same path at a time.
     */
    observe(path: RegExp | string, handler: (result: Result) => void) {
        if (typeof path === "string") {
            // Make initial request to populate the handler.
            this.request(path).then(handler);

            path = new RegExp("^" + path + "$");
        }

        this.observers.push({ matcher: path, handler });
        this.socket!.send(JSON.stringify([MobileOpcode.SUBSCRIBE, path.source])); // ask to observe the specified path.
    }

    /**
     * Stop observing the specified path. Does nothing if the path
     * isn't currently being observed.
     */
    unobserve(path: RegExp | string) {
        if (typeof path === "string") path = new RegExp("^" + path + "$");

        this.observers = this.observers.filter(x => {
            if (x.matcher.toString() !== path.toString()) return true;

            // Ensure that the websocket is open, which might not be the case if the unmount
            // happened due to a disconnection.
            if (this.socket && this.socket.readyState === WebSocket.OPEN) {
                // ask to stop observing
                this.socket!.send(JSON.stringify([MobileOpcode.UNSUBSCRIBE, (path as RegExp).source]));
            }

            return false;
        });
    }

    /**
     * Makes a request to the specified LCU endpoint with the specified
     * method and optional body. Returns a promise that resolves when the call
     * completes. Note that this promise will never be rejected, even for non-200
     * responses.
     */
    request(path: string, method: string = "GET", body?: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Result> {
        return new Promise(resolve => {
            // Without a connection, or when no answer comes, resolve with status 0 instead of waiting forever.
            if (!this.socket) return resolve({ status: 0, content: null });

            const id = this.idCounter++;
            const timer = setTimeout(() => {
                if (!this.requests[id]) return;
                delete this.requests[id];
                resolve({ status: 0, content: null });
            }, timeoutMs);
            this.requests[id] = (result: Result) => {
                clearTimeout(timer);
                resolve(result);
            };
            this.socket.send(JSON.stringify([MobileOpcode.REQUEST, id, path, method, body]));
        });
    }

    /**
     * Checks that the connection still answers, e.g. after the phone slept. If it doesn't, drops it
     * and reconnects, since phones often lose the connection without the page being told.
     */
    private checkConnection() {
        const socket = this.socket;
        if (!socket || this.connectionCheck) return;

        // Ask for the version: Conduit answers it right away, even when League is busy or closed.
        const timer = setTimeout(() => {
            this.connectionCheck = null;
            if (this.socket === socket) this.dropConnection(socket);
        }, CONNECTION_CHECK_MS);
        this.connectionCheck = () => {
            clearTimeout(timer);
            this.connectionCheck = null;
        };
        socket.send("[" + MobileOpcode.VERSION + "]");
    }

    /** Abandons a dead connection and reconnects with the saved token. */
    private dropConnection(socket: RiftSocket) {
        if (this.socket !== socket) return;
        this.socket = null; // the old socket's close handler then ignores it
        this.connected = false;
        this.connecting = false;
        this.resetPending();
        socket.close();

        if (getSavedSession(this.socketCode)) {
            this.reconnectCode = this.socketCode;
            this.reconnectAttempts = 0;
            this.scheduleReconnect(true);
        } else {
            this.showNotification("Connection to host closed.");
        }
    }

    /**
     * Forgets the lost connection's requests and subscriptions. Waiting requests resolve with status 0;
     * every screen subscribes again when it is shown on the new connection.
     */
    private resetPending() {
        const waiting = this.requests;
        this.requests = {};
        this.observers = [];
        Object.keys(waiting).forEach(id => waiting[+id]({ status: 0, content: null }));
    }

    /**
     * Handles any incoming messages from the websocket connection and notifies
     * listeners/resolves promises when applicable.
     */
    handleWebsocketMessage = (msg: MessageEvent) => {
        const data: WebsocketMessage = JSON.parse(msg.data);

        if (data[0] === MobileOpcode.UPDATE) {
            this.observers
                .filter(x => !!x.matcher.exec(data[1] as string))
                .forEach(x => x.handler({ status: +data[2], content: data[3] }));
        }

        if (data[0] === MobileOpcode.RESPONSE && this.requests[data[1] as number]) {
            this.requests[data[1] as number]({ status: data[2], content: data[3] });
            delete this.requests[data[1] as number];
        }

        if (data[0] === MobileOpcode.VERSION_RESPONSE && this.connectionCheck) {
            // The connection check got its answer: still connected, nothing to show.
            this.connectionCheck();
        } else if (data[0] === MobileOpcode.VERSION_RESPONSE) {
            this.showNotification("Connected to " + data[2]);
            this.setPeerVersion(<string>data[1]);
        }
    };

    /**
     * Weirdly enough, setting this directly in handleWebsocketManage makes vue go
     * haywire. This works fine though, so we use this instead.
     */
    private setPeerVersion(version: string) {
        this.peerVersion = new Version(version);
    }

    /**
     * Automatically (re)connects to the websocket.
     */
    private connect(code: string, pairingToken: string, retrying = false) {
        this.cancelReconnect();
        if (this.connectionCheck) this.connectionCheck(); // a new connection replaces the one being checked
        if (!retrying) this.reconnectAttempts = 0;
        if (this.socket) {
            const old = this.socket;
            this.socket = null;
            old.close();
        }

        // A QR pairing token wins; otherwise use the reconnect token saved after this phone was approved.
        const session = pairingToken ? null : getSavedSession(code);
        if (!pairingToken && !session) {
            this.showNotification("Scan the QR code in Mimic on your PC to connect this phone.");
            return;
        }

        this.connecting = true;

        try {
            const socket = new RiftSocket(code, pairingToken ? { pair: pairingToken } : { session: session! });
            this.socket = socket;
            this.socketCode = code;

            socket.onsession = token => saveSession(code, token);

            socket.onopen = () => {
                this.connected = true;
                this.connecting = false;
                this.reconnectCode = code;
                this.reconnectAttempts = 0;
                socket.send("[" + MobileOpcode.VERSION + "]");
            };

            socket.onmessage = this.handleWebsocketMessage;

            socket.onclose = () => {
                if (this.socket !== socket) return; // cancelled or replaced by a newer connection

                const wasConnecting = this.connecting;
                this.connecting = false;
                this.connected = false;
                this.resetPending();

                // The PC refused this phone, so the saved token is useless and a new QR scan is needed.
                // Keep the socket so the "Connection Denied" screen stays up.
                if (socket.state === RiftSocketState.FAILED_DESKTOP_DENY) {
                    clearSession();
                    this.reconnectCode = null;
                    return;
                }

                this.socket = null;

                // Retrying after a dropped connection: keep trying quietly for a while.
                if (retrying && wasConnecting) {
                    this.scheduleReconnect(false);
                    return;
                }

                if (wasConnecting) {
                    this.showNotification(session
                        ? "Couldn't reconnect to Mimic. Check that it is running, or scan the QR code again."
                        : "Couldn't connect. The QR code may have expired, so scan the current one.");
                    return;
                }

                // Lost an established connection: reconnect with the saved token.
                if (getSavedSession(code)) {
                    this.reconnectCode = code;
                    this.scheduleReconnect(false);
                } else {
                    this.showNotification("Connection to host closed.");
                }
            };
        } catch (e) {
            this.connecting = false;
            this.showNotification("Unexpected error.");
        }
    }

    /**
     * Reconnects with the saved token after a dropped connection. Waits while the page is hidden
     * (the visibilitychange handler resumes it) and backs off so a stopped PC is not hammered.
     */
    private scheduleReconnect(immediately: boolean) {
        const code = this.reconnectCode;
        if (!code || this.socket || this.reconnectTimer) return;
        if (document.visibilityState !== "visible") return;

        if (this.reconnectAttempts >= 5) {
            this.reconnectCode = null;
            this.reconnectAttempts = 0;
            this.showNotification("Lost the connection to Mimic. Press Connect to try again.");
            return;
        }

        const delay = immediately ? 0 : Math.min(1000 * Math.pow(2, this.reconnectAttempts), 8000);
        this.reconnectAttempts++;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.socket) this.connect(code, "", true);
        }, delay);
    }

    private cancelReconnect() {
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
    }

    /** Stops the current connection attempt, e.g. from the Cancel button. */
    public cancelConnection() {
        this.cancelReconnect();
        this.reconnectCode = null;
        const socket = this.socket;
        this.socket = null;
        this.connecting = false;
        if (socket) socket.close();
    }

    /**
     * Shows a notification that hides after a few moments.
     */
    public showNotification(content: string) {
        this.notifications.push(content);
        setTimeout(() => {
            this.notifications.splice(this.notifications.indexOf(content), 1);
        }, 8000);
    }
}
