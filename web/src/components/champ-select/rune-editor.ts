import Vue from "vue";
import { Component, Prop } from "vue-property-decorator";
import { default as ChampSelect, RunePage } from "./champ-select";
import Root from "../root/root";

interface Rune {
    id: number;
    name: string;
    icon: string;
}

interface RuneSlot {
    runes: Rune[];
}

interface RuneTree {
    id: number;
    name: string;
    icon: string;
    slots: RuneSlot[];
    statSlots: RuneSlot[];
}

// Short labels for the stat shards; anything else falls back to the client's name.
const STAT_DESCRIPTIONS: { [key: number]: string } = {
    5008: "Adaptive",
    5005: "Atk speed",
    5007: "Haste",
    5010: "Move speed",
    5001: "Scaling HP",
    5011: "Health",
    5013: "Tenacity"
};

// Current stat shard rows, used only if the client data has none.
const DEFAULT_STAT_ROWS = [[5008, 5005, 5007], [5008, 5010, 5001], [5011, 5013, 5001]];

@Component({})
export default class RuneEditor extends Vue {
    $root: Root;
    $parent: ChampSelect;

    @Prop()
    show: boolean;

    runes: RuneTree[] = [];
    secondaryIndex = 0;

    async created() {
        this.runes = await this.$parent.loadStatic("runesReforged.json");
    }

    /**
     * @returns the page currently selected, unless there are none
     */
    get currentPage() {
        const page = this.$parent.currentRunePage;
        return page && page.isEditable ? page : undefined;
    }

    /**
     * @returns the rune tree for the specified id
     */
    getRuneTree(id: number): RuneTree | undefined {
        return this.runes.filter(x => x.id === id)[0];
    }

    /** @returns the regular rows of the tree, or none while the data loads. */
    treeSlots(id: number): RuneSlot[] {
        const tree = this.getRuneTree(id);
        return tree ? tree.slots : [];
    }

    /** @returns the stat shard rows, as ids, from the client data when it has them. */
    get statRows(): number[][] {
        const tree = this.runes.filter(x => x.statSlots && x.statSlots.length)[0];
        return tree ? tree.statSlots.map(slot => slot.runes.map(rune => rune.id)) : DEFAULT_STAT_ROWS;
    }

    /**
     * Sets the primary tree of the current rune page to the specified tree id.
     * This will clear any of the current selections the user has made so far.
     * This will select the first tree that is not the selected tree as the
     * secondary tree, which will be precision most of the time.
     */
    selectPrimaryTree(id: number) {
        if (!this.currentPage) return;
        this.currentPage.primaryStyleId = id;
        const secondary = this.runes.filter(x => x.id !== id)[0];
        if (secondary) this.currentPage.subStyleId = secondary.id;

        // Reset all runes except the stat shards.
        this.currentPage.selectedPerkIds = [0, 0, 0, 0, 0, 0, this.currentPage.selectedPerkIds[6], this.currentPage.selectedPerkIds[7], this.currentPage.selectedPerkIds[8]];

        this.secondaryIndex = 0;
        this.savePage();
    }

    /**
     * Selects the specified primary rune in the specified slot.
     */
    selectPrimaryRune(slotIndex: number, id: number) {
        if (!this.currentPage) return;

        this.currentPage.selectedPerkIds[slotIndex] = id;
        (<any>this).$forceUpdate();
        this.savePage();
    }

    /**
     * Selects the specified secondary tree. This will clear all of the
     * currently selected secondary runes and check that the same tree is
     * not selected twice.
     */
    selectSecondaryTree(id: number) {
        if (!this.currentPage) return;
        if (this.currentPage.primaryStyleId === id) return;

        this.currentPage.subStyleId = id;
        this.currentPage.selectedPerkIds[4] = 0;
        this.currentPage.selectedPerkIds[5] = 0;

        this.savePage();
    }

    /**
     * Selects the specified secondary rune. This alternates so that the least
     * recently chosen secondary rune is replaced by the current choice.
     */
    selectSecondaryRune(id: number) {
        if (!this.currentPage) return;

        // Make sure that we are not selecting two runes from the same slot.
        const otherRune = this.currentPage.selectedPerkIds[4 + this.secondaryIndex];
        const slot = this.treeSlots(this.currentPage.subStyleId).filter(x => x.runes.filter(x => x.id === id).length !== 0)[0];
        if (!slot || slot.runes.filter(x => x.id === otherRune).length) return;

        this.secondaryIndex = (this.secondaryIndex + 1) % 2;
        this.currentPage.selectedPerkIds[4 + this.secondaryIndex] = id;
        (<any>this).$forceUpdate();

        this.savePage();
    }

    /**
     * Selects the specified stat rune in the specified slot.
     */
    selectStatRune(slotIndex: number, id: number) {
        if (!this.currentPage) return;

        this.currentPage.selectedPerkIds[6 + slotIndex] = id;
        (<any>this).$forceUpdate();
        this.savePage();
    }

    /**
     * Creates a new rune page and makes it the current selected page.
     */
    async addPage() {
        const rsp: RunePage = (await this.$root.request("/lol-perks/v1/pages", "POST", JSON.stringify({
            name: "Rune Page " + (this.$parent.runePages.length + 1),
            primaryStyleId: this.runes[0].id,
            secondaryStyleId: this.runes[1].id,
            selectedPerkIds: [0, 0, 0, 0, 0, 0, 0, 0, 0]
        }))).content;

        this.$parent.runePages.push(rsp);
        this.$parent.runePages.forEach(x => x.isActive = x === rsp);
        this.$root.request("/lol-perks/v1/currentpage", "PUT", "" + rsp.id);
    }

    /**
     * Saves the current page, overwriting the LCU version. This does not check if
     * there were any changes made before saving, so only call this when you are sure
     * that new changes need to be committed.
     */
    savePage() {
        if (!this.currentPage) return;

        this.$root.request("/lol-perks/v1/pages/" + this.currentPage.id, "PUT", JSON.stringify(this.currentPage));
    }

    /**
     * Deletes the current page. The LCU will automatically select a different page for us.
     */
    removePage() {
        if (!this.currentPage) return;

        this.$root.request("/lol-perks/v1/pages/" + this.currentPage.id, "DELETE");
        this.$parent.runePages = this.$parent.runePages.filter(x => x.id != this.currentPage!.id);
    }

    /** @returns the rune or tree artwork as a data URL from the client, or "" while it loads. */
    runeIcon(runeOrStyle: { icon?: string }): string {
        return runeOrStyle && runeOrStyle.icon ? this.$root.getAssetImage(runeOrStyle.icon) : "";
    }

    /** @returns a background style showing the rune or tree artwork, once it has loaded. */
    getRuneIconStyle(runeOrStyle: { icon?: string }) {
        const image = this.runeIcon(runeOrStyle);
        return image ? { backgroundImage: "url(" + image + ")" } : {};
    }

    /** @returns the stat shard rune for an id, for its artwork. */
    statRune(id: number): Rune | undefined {
        for (const tree of this.runes) {
            for (const slot of tree.statSlots || []) {
                const rune = slot.runes.filter(x => x.id === id)[0];
                if (rune) return rune;
            }
        }
        return undefined;
    }

    /**
     * @return short description of what a stat is
     */
    getStatDescription(id: number) {
        const rune = this.statRune(id);
        return STAT_DESCRIPTIONS[id] || (rune && rune.name) || "";
    }
}
