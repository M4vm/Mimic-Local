import Vue from "vue";
import Root from "../root/root";
import { Component, Prop, Watch } from "vue-property-decorator";
import { Role, roleImage as constantsRoleImage } from "../../constants";
import SlotRuneEditor from "./slot-rune-editor.vue";

/**
 * One Swiftplay pick, as the client stores it on a lobby member. The lobby has two of these
 * per player: a role with the champion, skin, runes and summoner spells to play there.
 */
export interface PlayerSlot {
    championId: number;
    skinId: number;
    positionPreference: string;
    perks: string; // JSON: { perkIds, perkStyle, perkSubStyle }
    spell1: number;
    spell2: number;
}

interface ChampionEntry {
    id: number;
    name: string;
}

interface SkinEntry {
    id: number;
    name: string;
    tilePath: string;
}

interface SpellEntry {
    id: number;
    name: string;
    iconPath: string;
}

interface RunePageEntry {
    id: number;
    name: string;
    primaryStyleId: number;
    subStyleId: number;
    selectedPerkIds: number[];
}

import { SlotPerks } from "./slot-rune-editor";

const ROLES = [
    { key: "TOP", name: "Top" },
    { key: "JUNGLE", name: "Jungle" },
    { key: "MIDDLE", name: "Mid" },
    { key: "BOTTOM", name: "Bot" },
    { key: "UTILITY", name: "Support" }
];

const TABS = [
    { key: "champion", name: "Champion" },
    { key: "skin", name: "Skin" },
    { key: "spells", name: "Spells" },
    { key: "runes", name: "Runes" }
];

/**
 * Editor for one of the local player's Swiftplay picks: role, champion, skin, summoner spells
 * and runes. Every change is saved to the client straight away, like in the League client.
 */
@Component({
    components: { SlotRuneEditor }
})
export default class SlotEditor extends Vue {
    $root: Root;

    @Prop()
    show: boolean;

    // Both of the local player's slots, as the lobby last reported them.
    @Prop()
    slots: PlayerSlot[];

    // The slot being edited, 0 or 1.
    @Prop()
    slotIndex: number;

    @Prop()
    summonerId: number;

    // The lobby's game mode, e.g. SWIFTPLAY. Decides which summoner spells are offered.
    @Prop()
    gameMode: string;

    ROLES = ROLES;
    TABS = TABS;
    tab = "champion";
    search = "";
    editingSpell = 1;
    editingRunes = false;

    // Changes not yet confirmed by a lobby update, so the editor responds immediately.
    draft: PlayerSlot[] | null = null;

    champions: ChampionEntry[] = [];
    skins: SkinEntry[] = [];
    skinsChampionId = 0;
    spells: SpellEntry[] = [];
    runePages: RunePageEntry[] = [];
    perkIcons: { [id: number]: string } = {};
    loadedStatic = false;

    @Watch("slots")
    slotsChanged() {
        this.draft = null;
    }

    @Watch("show")
    showChanged(show: boolean) {
        if (!show) return;
        this.tab = "champion";
        this.search = "";
        this.editingSpell = 1;
        this.editingRunes = false;
        this.loadStatic();
        this.loadRunePages();
        this.loadSkins();
    }

    /** @returns both slots, including changes still being saved */
    get currentSlots(): PlayerSlot[] {
        return this.draft || this.slots || [];
    }

    /** @returns the slot being edited */
    get current(): PlayerSlot {
        return this.currentSlots[this.slotIndex] || <any>{};
    }

    /** @returns the champions matching the search, by name */
    get filteredChampions(): ChampionEntry[] {
        const query = this.search.trim().toLowerCase();
        return query ? this.champions.filter(x => x.name.toLowerCase().indexOf(query) !== -1) : this.champions;
    }

    /** @returns the summoner spells available in this game mode */
    get availableSpells(): SpellEntry[] {
        return this.spells;
    }

    /** @returns the perks of the slot being edited, or null if it has none */
    get currentPerks(): SlotPerks | null {
        try {
            const perks = JSON.parse(this.current.perks || "null");
            return perks && Array.isArray(perks.perkIds) ? perks : null;
        } catch (_) {
            return null;
        }
    }

    /** @returns the name of the selected champion, or "" */
    get championName(): string {
        const champ = this.champions.filter(x => x.id === this.current.championId)[0];
        return champ ? champ.name : "";
    }

    /** Lets the search field select text; the app blocks text selection everywhere else. */
    setTyping(typing: boolean) {
        document.body.classList.toggle("in-input", typing);
    }

    roleImage(role: string) {
        return constantsRoleImage(<Role>role);
    }

    roleName(role: string) {
        const entry = ROLES.filter(x => x.key === role)[0];
        return entry ? entry.name : "No role";
    }

    championIcon(id: number): string {
        return this.$root.getAssetImage("/lol-game-data/assets/v1/champion-icons/" + (id > 0 ? id : -1) + ".png");
    }

    asset(path: string): string {
        return this.$root.getAssetImage(path);
    }

    spellIcon(id: number): string {
        const spell = this.spells.filter(x => x.id === id)[0];
        return spell ? this.$root.getAssetImage(spell.iconPath) : "";
    }

    spellName(id: number): string {
        const spell = this.spells.filter(x => x.id === id)[0];
        return spell ? spell.name : "Default";
    }

    keystoneIcon(perkIds: number[] | undefined): string {
        const id = perkIds && perkIds[0];
        return id && this.perkIcons[id] ? this.$root.getAssetImage(this.perkIcons[id]) : "";
    }

    /** @returns whether the rune page has the same runes as the slot being edited */
    isCurrentRunePage(page: RunePageEntry): boolean {
        const perks = this.currentPerks;
        return !!perks && perks.perkStyle === page.primaryStyleId && perks.perkSubStyle === page.subStyleId
            && perks.perkIds.join(",") === page.selectedPerkIds.join(",");
    }

    /** @returns the rune page whose runes the slot uses, if any */
    get currentRunePageName(): string {
        if (!this.currentPerks) return "No runes";
        const page = this.runePages.filter(x => this.isCurrentRunePage(x))[0];
        return page ? page.name : "Custom runes";
    }

    /**
     * Saves both slots with the specified change to the slot being edited.
     */
    private update(change: Partial<PlayerSlot>) {
        const slots = this.currentSlots.map(x => ({ ...x }));
        const slot = slots[this.slotIndex];
        if (!slot) return;

        // The two picks need different roles, so taking the other pick's role swaps them.
        const other = slots[1 - this.slotIndex];
        if (change.positionPreference && other && other.positionPreference === change.positionPreference) {
            other.positionPreference = slot.positionPreference;
        }

        Object.assign(slot, change);
        this.draft = slots;
        this.save(slots, true);
    }

    /**
     * Sends the slots to the client. The client sometimes answers 201 but keeps the old value
     * (it also manages these picks itself), so the result is read back once and resent if needed.
     */
    private async save(slots: PlayerSlot[], retry: boolean) {
        const path = "/lol-lobby/v1/lobby/members/localMember/player-slots";
        const body = JSON.stringify(slots);
        this.lastSaved = body;

        const result = await this.$root.request(path, "PUT", body);
        if (result.status >= 400) {
            this.draft = null;
            this.$root.showNotification("League didn't accept that pick.");
            return;
        }
        if (!retry) return;

        await new Promise(resolve => setTimeout(resolve, 2500));
        if (this.lastSaved !== body) return; // a newer change was saved meanwhile

        const check = await this.$root.request(path);
        const fields: (keyof PlayerSlot)[] = ["championId", "skinId", "positionPreference", "perks", "spell1", "spell2"];
        const stuck = check.status === 200 && Array.isArray(check.content)
            && slots.every((x, i) => check.content[i] && fields.every(f => check.content[i][f] === x[f]));
        if (!stuck && this.lastSaved === body) this.save(slots, false);
    }

    private lastSaved = "";

    setRole(role: string) {
        if (this.current.positionPreference !== role) this.update({ positionPreference: role });
    }

    setChampion(id: number) {
        if (this.current.championId === id) return;
        // Every champion's base skin id is its champion id times 1000.
        this.update({ championId: id, skinId: id * 1000 });
        this.loadSkins(id);
        this.tab = "skin";
    }

    setSkin(id: number) {
        if (this.current.skinId !== id) this.update({ skinId: id });
    }

    setSpell(id: number) {
        const key: "spell1" | "spell2" = this.editingSpell === 1 ? "spell1" : "spell2";
        const otherKey: "spell1" | "spell2" = this.editingSpell === 1 ? "spell2" : "spell1";
        const change: Partial<PlayerSlot> = {};
        change[key] = id;

        // The same spell can't be on both keys, so picking the other key's spell swaps them.
        if (this.current[otherKey] === id) change[otherKey] = this.current[key];
        this.update(change);

        // Move on to the other key, like the client does.
        this.editingSpell = this.editingSpell === 1 ? 2 : 1;
    }

    /** Saves runes edited directly on the pick. */
    setPerks(perks: SlotPerks) {
        this.update({ perks: JSON.stringify(perks) });
    }

    setRunePage(page: RunePageEntry) {
        this.update({
            perks: JSON.stringify({
                perkIds: page.selectedPerkIds,
                perkStyle: page.primaryStyleId,
                perkSubStyle: page.subStyleId
            })
        });
    }

    /**
     * Loads the champions, summoner spells and rune icons once.
     */
    private async loadStatic() {
        if (this.loadedStatic) return;
        this.loadedStatic = true;

        const [champions, spells, perks] = await Promise.all([
            this.$root.request("/lol-champions/v1/owned-champions-minimal"),
            this.$root.request("/lol-game-data/assets/v1/summoner-spells.json"),
            this.$root.request("/lol-game-data/assets/v1/perks.json")
        ]);

        if (champions.status === 200 && Array.isArray(champions.content)) {
            this.champions = champions.content
                // Only Summoner's Rift champions. The list also holds mode-only copies such as the
                // "League Classic" ones (alias Jade_*, ids 60000+), which Swiftplay can't use.
                .filter((x: any) => x.id > 0 && x.id < 10000 && !/^Jade_/.test(x.alias || "")
                    && x.isVisibleInClient !== false && x.ownership
                    && (x.ownership.owned || x.freeToPlay || (x.ownership.rental && x.ownership.rental.rented)))
                .map((x: any) => ({ id: x.id, name: x.name }))
                .sort((a: ChampionEntry, b: ChampionEntry) => a.name.localeCompare(b.name));
        } else {
            this.loadedStatic = false; // try again next time
        }

        if (spells.status === 200 && Array.isArray(spells.content)) {
            const mode = this.gameMode || "CLASSIC";
            this.spells = spells.content
                .filter((x: any) => x.id > 0 && x.name && Array.isArray(x.gameModes) && x.gameModes.indexOf(mode) !== -1)
                .map((x: any) => ({ id: x.id, name: x.name, iconPath: x.iconPath }))
                .sort((a: SpellEntry, b: SpellEntry) => a.name.localeCompare(b.name));
        }

        if (perks.status === 200 && Array.isArray(perks.content)) {
            const icons: { [id: number]: string } = {};
            perks.content.forEach((x: any) => x && (icons[x.id] = x.iconPath));
            this.perkIcons = icons;
        }
    }

    /**
     * Loads the player's rune pages, which they can apply to the pick.
     */
    private async loadRunePages() {
        const result = await this.$root.request("/lol-perks/v1/pages");
        if (result.status !== 200 || !Array.isArray(result.content)) return;

        this.runePages = result.content
            .filter((x: any) => Array.isArray(x.selectedPerkIds) && x.selectedPerkIds.length >= 9 && x.primaryStyleId && x.subStyleId)
            .sort((a: any, b: any) => (a.order || 0) - (b.order || 0))
            .map((x: any) => ({
                id: x.id,
                name: x.name,
                primaryStyleId: x.primaryStyleId,
                subStyleId: x.subStyleId,
                selectedPerkIds: x.selectedPerkIds
            }));
    }

    /**
     * Loads the owned skins of the pick's champion.
     */
    private async loadSkins(championId = this.current.championId) {
        if (!championId || !this.summonerId) {
            this.skins = [];
            this.skinsChampionId = 0;
            return;
        }
        if (this.skinsChampionId === championId) return;

        this.skinsChampionId = championId;
        this.skins = [];
        const result = await this.$root.request("/lol-champions/v1/inventories/" + this.summonerId + "/champions/" + championId + "/skins");
        if (this.skinsChampionId !== championId) return; // the champion changed meanwhile
        if (result.status !== 200 || !Array.isArray(result.content)) return;

        this.skins = result.content
            .filter((x: any) => x.isBase || (x.ownership && x.ownership.owned))
            .map((x: any) => ({ id: x.id, name: x.isBase ? "Default" : x.name, tilePath: x.tilePath }));
    }
}
