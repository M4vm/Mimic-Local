/**
 * Keeps League images on the phone (IndexedDB), so champion select shows them right away after the
 * first time, even after a refresh or reconnect. Entries are dropped after two weeks, so images
 * League changes in a patch are fetched again. Everything here fails quietly: without storage
 * (private browsing, storage full) images just load from the PC as before.
 */

const DB_NAME = "mimic-asset-cache";
const STORE = "images";
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

interface Entry {
    path: string;
    url: string;
    savedAt: number;
}

let database: Promise<IDBDatabase | null> | null = null;
let entries: Promise<{ [path: string]: string }> | null = null;

function openDatabase(): Promise<IDBDatabase | null> {
    if (!database) {
        database = new Promise(resolve => {
            try {
                const request = indexedDB.open(DB_NAME, 1);
                request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "path" });
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => resolve(null);
                request.onblocked = () => resolve(null);
            } catch (e) {
                resolve(null);
            }
        });
    }
    return database;
}

/** Reads every saved image once, so later lookups don't each wait for the database. */
function loadEntries(): Promise<{ [path: string]: string }> {
    if (!entries) {
        entries = openDatabase().then(db => new Promise<{ [path: string]: string }>(resolve => {
            const found: { [path: string]: string } = {};
            if (!db) return resolve(found);
            try {
                const request = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
                request.onsuccess = () => {
                    const now = Date.now();
                    (<Entry[]>request.result || []).forEach(entry => {
                        if (entry && typeof entry.url === "string" && now - entry.savedAt < MAX_AGE_MS) found[entry.path] = entry.url;
                    });
                    resolve(found);
                };
                request.onerror = () => resolve(found);
            } catch (e) {
                resolve(found);
            }
        }));
    }
    return entries;
}

/** @returns the saved data URL for the image, or null if it isn't saved. */
export function getCachedAsset(path: string): Promise<string | null> {
    return loadEntries().then(found => found[path] || null);
}

/** Saves the image's data URL for next time. */
export function saveCachedAsset(path: string, url: string) {
    loadEntries().then(found => { found[path] = url; });
    openDatabase().then(db => {
        if (!db) return;
        try {
            db.transaction(STORE, "readwrite").objectStore(STORE).put(<Entry>{ path, url, savedAt: Date.now() });
        } catch (e) {
            // Storage full or unavailable: the image still shows, it just isn't saved.
        }
    });
}
