import * as express from "express";
import * as bodyParser from "body-parser";
import * as os from "os";

import * as db from "./database";

// The browser app and API share one origin, so cross-origin access is unnecessary.
const app = express();
app.use(bodyParser.json());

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
    // Check that they provided a public key.
    if (typeof req.body.pubkey !== "string") {
        return res.status(400).json({
            ok: false,
            error: "Missing public key."
        });
    }

    // Generate a new unique code.
    const code = await db.generateCode(req.body.pubkey);
    console.log("[+] New Conduit registered. Code: " + code);

    // The code is local pairing state, not a Mimic account or remote credential.
    res.json({
        ok: true,
        code
    });
});

export default app;
