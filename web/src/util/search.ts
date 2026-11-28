/**
 * Lower-cases a champion name or search text and drops everything but letters and digits, so
 * "kaisa" finds "Kai'Sa", "chogath" finds "Cho'Gath" and "nunu" finds "Nunu & Willump".
 */
export function normalizeSearch(text: string): string {
    return (text || "").toLocaleLowerCase().replace(/[^a-z0-9À-ɏ]+/g, "");
}

/** @returns whether the name matches the search text (an empty search matches everything). */
export function matchesSearch(query: string, ...names: string[]): boolean {
    const needle = normalizeSearch(query);
    return !needle || names.some(name => normalizeSearch(name).indexOf(needle) !== -1);
}
