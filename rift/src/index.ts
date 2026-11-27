import * as db from "./database";
import * as http from "http";
import app from "./web";
import WebSocketManager from "./sockets";
import * as path from "path";
import * as express from "express";
const PORT = process.env.PORT || 51001;

(async() => {
    console.log("[+] Starting local Mimic service...");
    await db.create();

    const server = http.createServer(app);

    // Serve the built mobile interface from this same local process.
    const webDirectory = path.resolve(__dirname, "../../web/dist");
    app.use(express.static(webDirectory));
    app.get("*", (_req, res) => res.sendFile(path.join(webDirectory, "index.html")));

    const sockets = new WebSocketManager();
    server.on("upgrade", sockets.handleUpgradeRequest);

    console.log("[+] Local interface and LAN pairing listening on 0.0.0.0:" + PORT + "... ^C to exit.");
    server.listen(PORT);
})();
