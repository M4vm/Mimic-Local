import Vue from "vue";
import Root from "../root/root";
import { Component, Prop, Watch } from "vue-property-decorator";
import { loadRuneTrees, statRows, findStatRune, STAT_DESCRIPTIONS, RuneTree, RuneSlot, Rune } from "@/util/runes";

/** The runes of a Swiftplay pick, as stored in its perks string. */
export interface SlotPerks {
    perkIds: number[];
    perkStyle: number;
    perkSubStyle: number;
}

/**
 * Edits the runes of one Swiftplay pick directly, without touching the player's rune pages.
 * Choices stay local until Save Runes, which emits "change" with the new perks and closes.
 * Saving on every tap let the client's own slot updates overwrite half-finished edits.
 */
@Component
export default class SlotRuneEditor extends Vue {
    $root: Root;

    @Prop()
    show: boolean;

    @Prop()
    perks: SlotPerks | null;

    trees: RuneTree[] = [];
    draft: SlotPerks | null = null;

    // Which of the two secondary runes the next secondary pick replaces.
    secondaryIndex = 0;

    async mounted() {
        this.trees = await loadRuneTrees(path => this.$root.request(path));
    }

    @Watch("show")
    showChanged() {
        this.draft = null;
        this.secondaryIndex = 0;
    }

    /** @returns the runes being edited, or a blank page in the first tree if the pick has none */
    get page(): SlotPerks {
        if (this.draft) return this.draft;
        if (this.perks && Array.isArray(this.perks.perkIds)) {
            const ids = this.perks.perkIds.slice(0, 9);
            while (ids.length < 9) ids.push(0);
            return { perkIds: ids, perkStyle: this.perks.perkStyle, perkSubStyle: this.perks.perkSubStyle };
        }

        const rows = this.statRows;
        const first = this.trees[0], second = this.trees[1];
        return {
            perkIds: [0, 0, 0, 0, 0, 0, rows[0][0], rows[1][0], rows[2][rows[2].length - 1]],
            perkStyle: first ? first.id : 0,
            perkSubStyle: second ? second.id : 0
        };
    }

    get statRows(): number[][] {
        return statRows(this.trees);
    }

    tree(id: number): RuneTree | undefined {
        return this.trees.filter(x => x.id === id)[0];
    }

    treeSlots(id: number): RuneSlot[] {
        const tree = this.tree(id);
        return tree ? tree.slots : [];
    }

    icon(runeOrTree: { icon?: string } | undefined): string {
        return runeOrTree && runeOrTree.icon ? this.$root.getAssetImage(runeOrTree.icon) : "";
    }

    statRune(id: number): Rune | undefined {
        return findStatRune(this.trees, id);
    }

    statName(id: number): string {
        const rune = this.statRune(id);
        return STAT_DESCRIPTIONS[id] || (rune && rune.name) || "";
    }

    /** @returns whether there are unsaved changes */
    get changed(): boolean {
        return !!this.draft;
    }

    /** Applies a change to the local copy of the page. */
    private change(edit: (page: SlotPerks) => void) {
        const page: SlotPerks = { ...this.page, perkIds: this.page.perkIds.slice() };
        edit(page);
        this.draft = page;
    }

    /** Saves the edited runes to the pick and closes the editor. */
    save() {
        if (!this.draft) return;
        this.$emit("change", this.draft);
        this.$emit("close");
    }

    selectPrimaryTree(id: number) {
        if (this.page.perkStyle === id) return;
        this.change(page => {
            page.perkStyle = id;
            if (page.perkSubStyle === id) {
                const other = this.trees.filter(x => x.id !== id)[0];
                page.perkSubStyle = other ? other.id : 0;
                page.perkIds[4] = page.perkIds[5] = 0;
            }
            // The primary runes belong to the old tree, so clear them.
            for (let i = 0; i < 4; i++) page.perkIds[i] = 0;
        });
    }

    selectPrimaryRune(row: number, id: number) {
        this.change(page => page.perkIds[row] = id);
    }

    selectSecondaryTree(id: number) {
        if (this.page.perkStyle === id || this.page.perkSubStyle === id) return;
        this.change(page => {
            page.perkSubStyle = id;
            page.perkIds[4] = page.perkIds[5] = 0;
        });
        this.secondaryIndex = 0;
    }

    /**
     * Picks a secondary rune. Two can be picked from different rows; a pick from a row that
     * already has one replaces it, otherwise the older of the two is replaced.
     */
    selectSecondaryRune(id: number) {
        const ids = this.page.perkIds;
        if (ids[4] === id || ids[5] === id) return;

        const row = this.treeSlots(this.page.perkSubStyle).filter(slot => slot.runes.some(x => x.id === id))[0];
        const sameRow = [4, 5].filter(i => row && row.runes.some(x => x.id === ids[i]))[0];
        const empty = [4, 5].filter(i => !ids[i])[0];
        const index = sameRow !== undefined ? sameRow : empty !== undefined ? empty : 4 + this.secondaryIndex;

        this.change(page => page.perkIds[index] = id);
        this.secondaryIndex = index === 4 ? 1 : 0;
    }

    selectStat(row: number, id: number) {
        this.change(page => page.perkIds[6 + row] = id);
    }
}
