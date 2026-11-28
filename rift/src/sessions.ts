import { createHash, randomBytes } from "crypto";
import * as fs from "fs";

/**
 * Reconnect tokens for phones that Conduit has already approved. The QR pairing token is
 * short lived and is dropped from the URL after the first connection, so without these a
 * phone would need a fresh QR scan every time the browser reloads the page.
 *
 * A reconnect token only opens the relay socket, like a pairing token. Conduit still checks
 * the device's encrypted identity on every connection, so removing a device in Conduit
 * still locks it out. Only hashes are stored on disk.
 */
const FILE = "sessions.json";
const LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

let sessions: { [hash: string]: { code: string, expires: number } } = load();

function load() {
    try {
        const parsed = JSON.parse(fs.readFileSync(FILE, "utf8"));
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch (_) {
        return {};
    }
}

function save() {
    try {
        fs.writeFileSync(FILE, JSON.stringify(sessions));
    } catch (e) {
        console.warn("[-] Could not save reconnect tokens: " + e.message);
    }
}

function hash(token: string) {
    return createHash("sha256").update(token).digest("hex");
}

function prune() {
    const now = Date.now();
    for (const key of Object.keys(sessions)) {
        if (sessions[key].expires < now) delete sessions[key];
    }
}

/** Issues a new reconnect token for an approved phone connected to the specified code. */
export function issue(code: string): string {
    prune();
    const token = randomBytes(32).toString("hex");
    sessions[hash(token)] = { code, expires: Date.now() + LIFETIME_MS };
    save();
    return token;
}

/** @returns whether the token is a live reconnect token for the code. Extends its lifetime when it is. */
export function validate(code: string, candidate: string): boolean {
    if (!TOKEN_PATTERN.test(candidate)) return false;
    const key = hash(candidate);
    const entry = sessions[key];
    if (!entry || entry.code !== code) return false;
    if (entry.expires < Date.now()) {
        delete sessions[key];
        save();
        return false;
    }

    entry.expires = Date.now() + LIFETIME_MS;
    save();
    return true;
}

/** Forgets a reconnect token, for example after Conduit denied the device. */
export function revoke(candidate: string) {
    if (!TOKEN_PATTERN.test(candidate)) return;
    const key = hash(candidate);
    if (sessions[key]) {
        delete sessions[key];
        save();
    }
}
