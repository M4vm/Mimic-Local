import * as express from "express";
import * as bodyParser from "body-parser";

import * as db from "./database";

// The browser app and API share one origin, so cross-origin access is unnecessary.
const app = express();
app.use(bodyParser.json());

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
