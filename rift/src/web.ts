import * as express from "express";
import * as bodyParser from "body-parser";
import * as os from "os";
import * as net from "net";
import * as crypto from "crypto";

import * as db from "./database";
import * as pairing from "./pairing";

// The browser app and API share one origin, so cross-origin access is unnecessary.
const app = express();
app.use((req, res, next) => {
    const address = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
    const ip = net.isIP(address);
    const private4 = ip === 4 && (/^(10\.|127\.|169\.254\.|192\.168\.)/.test(address)
        || /^172\.(1[6-9]|2\d|3[01])\./.test(address));
    const private6 = ip === 6 && (address === "::1" || /^(fc|fd|fe80:)/i.test(address));
    if (!private4 && !private6) return res.status(403).end();
    next();
});
app.use(bodyParser.json({ limit: "16kb", strict: true }));

app.get("/api/status", (req, res) => {
    const addresses: string[] = [];
    const interfaces = os.networkInterfaces();
    Object.keys(interfaces).forEach(name => {
        (interfaces[name] || []).forEach(address => {
            if (address.family === "IPv4" && !address.internal && addresses.indexOf(address.address) < 0)
                addresses.push(address.address);
        });
    });
    const port = req.app.get("mimicPort") || 3000;
    const hostname = req.app.get("mimicHostname");
    res.json({
        running: true,
        port,
        hostname,
        addresses,
        urls: ["http://127.0.0.1:" + port]
            .concat(hostname ? ["http://" + hostname + ":" + port] : [])
            .concat(addresses.map(address => "http://" + address + ":" + port))
    });
});

// Register this local Conduit instance and return its LAN pairing code.
app.post("/register", async (req, res) => {
    if (!isControllerRequest(req)) return res.status(403).json({ ok: false });
    // Check that they provided a public key.
    if (req.is("application/json") !== "application/json" || typeof req.body.pubkey !== "string"
        || req.body.pubkey.length > 8192 || !/^[A-Za-z0-9+/=\r\n]+$/.test(req.body.pubkey)) {
        return res.status(400).json({
            ok: false,
            error: "Missing public key."
        });
    }
    const decodedKey = Buffer.from(req.body.pubkey.replace(/[\r\n]/g, ""), "base64");
    if (decodedKey.length < 128 || decodedKey.length > 8192)
        return res.status(400).json({ ok: false, error: "Invalid public key." });

    // Generate a new unique code.
    // Conduit sends the code it remembers, if any, so it survives a new install folder.
    const preferred = typeof req.body.code === "string" ? req.body.code : undefined;
    const code = await db.generateCode(req.body.pubkey, preferred);
    console.log("[+] New Conduit registered. Code: " + code);

    // The code is local pairing state, not a Mimic account or remote credential.
    res.json({
        ok: true,
        code
    });
});

app.post("/api/pairing-token", async (req, res) => {
    if (!isControllerRequest(req)) return res.status(403).json({ error: "Forbidden" });
    if (req.is("application/json") !== "application/json" || !req.body || !/^\d{6}$/.test(req.body.code))
        return res.status(400).json({ error: "Invalid pairing code" });
    if (!(await db.lookup(req.body.code))) return res.status(404).json({ error: "Unknown pairing code" });
    res.setHeader("Cache-Control", "no-store");
    res.json(pairing.issue(req.body.code));
});

function isControllerRequest(req: express.Request): boolean {
    const address = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
    const token = process.env.MIMIC_CONTROL_TOKEN || "";
    const supplied = req.get("X-Mimic-Control-Token") || "";
    return !!token && (address === "127.0.0.1" || address === "::1")
        && supplied.length === token.length
        && crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(token));
}

export default app;
