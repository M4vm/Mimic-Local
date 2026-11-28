/** A single rune, with its artwork path in the client's game data. */
export interface Rune {
    id: number;
    name: string;
    icon: string;
}

export interface RuneSlot {
    runes: Rune[];
}

/** A rune tree (style): its regular rows, keystones first, and the stat shard rows. */
export interface RuneTree {
    id: number;
    name: string;
    icon: string;
    slots: RuneSlot[];
    statSlots: RuneSlot[];
}

// Current stat shard rows, used only if the client data has none.
export const DEFAULT_STAT_ROWS = [[5008, 5005, 5007], [5008, 5010, 5001], [5011, 5013, 5001]];

// Short labels for the stat shards; anything else falls back to the client's name.
export const STAT_DESCRIPTIONS: { [key: number]: string } = {
    5008: "Adaptive",
    5005: "Atk speed",
    5007: "Haste",
    5010: "Move speed",
    5001: "Scaling HP",
    5011: "Health",
    5013: "Tenacity"
};

type Request = (path: string) => Promise<{ status: number, content: any }>;

/**
 * Builds the rune trees from the client's perkstyles.json and perks.json. Each style lists its
 * rows as bare perk ids ("perks"), so names and icons come from perks.json. The stat shard rows
 * (type kStatMod) are kept apart from the regular rows.
 */
export async function loadRuneTrees(request: Request): Promise<RuneTree[]> {
    const [stylesResult, perksResult] = await Promise.all([
        request("/lol-game-data/assets/v1/perkstyles.json"),
        request("/lol-game-data/assets/v1/perks.json")
    ]);

    const stylesContent = stylesResult.status === 200 ? stylesResult.content : null;
    const styles: any[] = stylesContent && Array.isArray(stylesContent.styles) ? stylesContent.styles
        : Array.isArray(stylesContent) ? stylesContent : [];

    const perks: { [id: number]: { name: string, iconPath: string } } = {};
    if (perksResult.status === 200 && Array.isArray(perksResult.content)) {
        perksResult.content.forEach((perk: any) => perk && (perks[perk.id] = { name: perk.name, iconPath: perk.iconPath }));
    }

    const toRune = (entry: any): Rune => {
        const id = typeof entry === "number" ? entry : entry && entry.id;
        const perk = perks[id] || <any>{};
        return { id, name: perk.name || (entry && entry.name) || "", icon: perk.iconPath || "" };
    };

    return styles
        .filter(style => style && style.id && Array.isArray(style.slots))
        .sort((a, b) => a.id - b.id)
        .map(style => ({
            id: style.id,
            name: style.name,
            icon: style.iconPath || "",
            slots: style.slots
                .filter((slot: any) => slot.type !== "kStatMod")
                .map((slot: any) => ({ runes: (slot.perks || slot.runes || []).map(toRune) })),
            statSlots: style.slots
                .filter((slot: any) => slot.type === "kStatMod")
                .map((slot: any) => ({ runes: (slot.perks || []).map(toRune) }))
        }));
}

/** @returns the stat shard rows, as ids, from the client data when it has them. */
export function statRows(trees: RuneTree[]): number[][] {
    const tree = trees.filter(x => x.statSlots && x.statSlots.length)[0];
    return tree ? tree.statSlots.map(slot => slot.runes.map(rune => rune.id)) : DEFAULT_STAT_ROWS;
}

/** @returns the stat shard rune with the id, for its artwork and name. */
export function findStatRune(trees: RuneTree[], id: number): Rune | undefined {
    for (const tree of trees) {
        for (const slot of tree.statSlots || []) {
            const rune = slot.runes.filter(x => x.id === id)[0];
            if (rune) return rune;
        }
    }
    return undefined;
}
