/**
 * Helpers for summoner identity. Since the Riot ID migration the LCU returns an empty
 * `displayName`; the visible name is now `gameName` (with a separate `tagLine`).
 */

/** @returns the name to show for a summoner/lobby/champ-select object, or the fallback if none is known. */
export function summonerName(summoner: any, fallback = "Unknown"): string {
    if (!summoner) return fallback;
    return summoner.gameName || summoner.displayName || summoner.summonerName || fallback;
}

/** @returns the local League asset path for a profile icon, or "" for an invalid id. */
export function profileIconPath(iconId: number | undefined | null): string {
    if (typeof iconId !== "number" || !Number.isInteger(iconId) || iconId < 0) return "";
    return "/lol-game-data/assets/v1/profile-icons/" + iconId + ".jpg";
}
