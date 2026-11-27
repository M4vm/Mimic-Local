import * as http from "http";
import app from "./web";
import WebSocketManager from "./sockets";
import * as path from "path";
import * as express from "express";
import * as fs from "fs";
import * as os from "os";
import * as db from "./database";
import { MdnsAdvertiser } from "./mdns";

const requestedPort = Number(process.env.PORT);
const DEFAULT_PORT = requestedPort >= 1024 && requestedPort <= 65535 ? requestedPort : 3000;
const LOCK_PATH = path.resolve(__dirname, "../mimic-local.pid");

function isMimicServiceRunning(port: number): Promise<boolean> {
    return new Promise(resolve => {
        let settled = false;
        const finish = (running: boolean) => {
            if (settled) return;
            settled = true;
            resolve(running);
        };

        const request = http.get({ host: "127.0.0.1", port, path: "/api/status", timeout: 300 }, response => {
            let body = "";
            response.on("data", chunk => {
                if (body.length < 4096) body += chunk.toString();
            });
            response.on("end", () => {
                try {
                    const status = JSON.parse(body);
                    finish(response.statusCode === 200 && status.running === true && Number(status.port) === port);
                } catch (_) { finish(false); }
            });
        });
        request.on("timeout", () => request.abort());
        request.on("error", () => finish(false));
    });
}

async function isMimicServiceListening(): Promise<boolean> {
    const lastPort = Math.min(DEFAULT_PORT + 100, 65535);
    const ports: number[] = [];
    for (let port = DEFAULT_PORT; port <= lastPort; port++) ports.push(port);
    return (await Promise.all(ports.map(isMimicServiceRunning))).some(Boolean);
}

async function acquireInstanceLock() {
    let previousLock: string;
    try {
        const fd = fs.openSync(LOCK_PATH, "wx");
        fs.writeSync(fd, String(process.pid));
        fs.closeSync(fd);
        return;
    } catch (e) {
        if (e.code !== "EEXIST") throw e;
        previousLock = fs.readFileSync(LOCK_PATH, "utf8");
    }

    // A PID can be reused by an unrelated Windows process. Only a responsive
    // Mimic health endpoint proves that this service instance is still active.
    for (let attempt = 0; attempt < 8; attempt++) {
        if (await isMimicServiceListening())
            throw new Error("Mimic Local is already running.");
        if (attempt < 7) await new Promise(resolve => setTimeout(resolve, 250));
    }

    const currentLock = fs.readFileSync(LOCK_PATH, "utf8");
    if (currentLock !== previousLock)
        throw new Error("Mimic Local is already starting.");
    fs.unlinkSync(LOCK_PATH);

    const fd = fs.openSync(LOCK_PATH, "wx");
    fs.writeSync(fd, String(process.pid));
    fs.closeSync(fd);
}

function getLanAddresses(): string[] {
    const interfaces = os.networkInterfaces();
    const addresses: string[] = [];
    Object.keys(interfaces).forEach(name => {
        (interfaces[name] || []).forEach(address => {
            if (address.family === "IPv4" && !address.internal && addresses.indexOf(address.address) < 0) {
                addresses.push(address.address);
            }
        });
    });
    return addresses;
}

function listenOnAvailablePort(server: http.Server, port: number): Promise<number> {
    return new Promise((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
            server.removeListener("listening", onListening);
            if (err.code === "EADDRINUSE" && port < Math.min(DEFAULT_PORT + 100, 65535)) {
                listenOnAvailablePort(server, port + 1).then(resolve, reject);
            } else {
                reject(err);
            }
        };
        const onListening = () => {
            server.removeListener("error", onError);
            resolve((server.address() as any).port);
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, "0.0.0.0");
    });
}

(async() => {
    await acquireInstanceLock();
    console.log("[+] Starting local Mimic service...");
    await db.create();

    const server = http.createServer(app);

    // Serve the built mobile interface from this same local process.
    const webDirectory = path.resolve(__dirname, "../../web/dist");
    app.use(express.static(webDirectory));
    app.get("*", (_req, res) => res.sendFile(path.join(webDirectory, "index.html")));

    const sockets = new WebSocketManager();
    server.on("upgrade", sockets.handleUpgradeRequest);

    const port = await listenOnAvailablePort(server, DEFAULT_PORT);
    app.set("mimicPort", port);
    const mdns = new MdnsAdvertiser(port);
    const discoveredHost = mdns.getHostname();
    app.set("mimicHostname", discoveredHost);
    const addresses = getLanAddresses();
    const urls = ["http://127.0.0.1:" + port, "http://" + discoveredHost + ":" + port]
        .concat(addresses.map(address => "http://" + address + ":" + port));
    console.log("MIMIC_SERVER_READY " + port + " " + urls.join(" "));
    console.log("[+] Local interface and LAN pairing listening on 0.0.0.0:" + port + ".");

    let shuttingDown = false;
    const shutdown = () => {
        if (shuttingDown) return;
        shuttingDown = true;
        mdns.close();
        sockets.close();
        server.close(async () => {
            await db.close();
            try {
                const pid = Number(fs.readFileSync(LOCK_PATH, "utf8"));
                if (pid === process.pid) fs.unlinkSync(LOCK_PATH);
            } catch (_) { }
            console.log("MIMIC_SERVER_STOPPED");
            process.exit(0);
        });
        setTimeout(() => process.exit(0), 5000);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    process.stdin.on("data", shutdown);
    // When launched by Conduit, stdin is a pipe owned by Conduit. If Conduit exits or is killed
    // (e.g. stopping the debugger), the pipe closes; exit too instead of lingering on the port.
    if (process.env.MIMIC_CONTROL_TOKEN) {
        process.stdin.on("end", shutdown);
        process.stdin.on("close", shutdown);
    }
})();
