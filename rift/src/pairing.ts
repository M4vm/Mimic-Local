import { randomBytes, timingSafeEqual } from "crypto";

const tokens = new Map<string, { value: string, expires: number }>();
const LIFETIME_MS = 10 * 60 * 1000;

export function issue(code: string): { token: string, expiresInSeconds: number } {
    const token = randomBytes(32).toString("hex");
    tokens.set(code, { value: token, expires: Date.now() + LIFETIME_MS });
    return { token, expiresInSeconds: LIFETIME_MS / 1000 };
}

export function validate(code: string, candidate: string): boolean {
    const entry = tokens.get(code);
    if (!entry || entry.expires < Date.now() || !/^[a-f0-9]{64}$/.test(candidate)) {
        if (entry && entry.expires < Date.now()) tokens.delete(code);
        return false;
    }
    return timingSafeEqual(Buffer.from(entry.value, "hex"), Buffer.from(candidate, "hex"));
}
