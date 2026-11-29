import Vue from "vue";
import { Component, Prop, Watch } from "vue-property-decorator";
import { BRAVERY_CHAMPION_ID, NO_BAN_CHAMPION_ID, ChampSelectAction, ChampSelectState, default as ChampSelect } from "./champ-select";
import Root from "../root/root";
import { OFFLINE_ICON } from "@/constants";
import { matchesSearch } from "@/util/search";

@Component
export default class ChampionPicker extends Vue {
    $root: Root;
    $parent: ChampSelect;

    @Prop()
    state: ChampSelectState;

    @Prop()
    show: boolean;

    // List of champions that the current user can select. Includes banned champions.
    pickableChampions: number[] = [];

    // List of champions that the current user can ban. Includes already banned champions.
    bannableChampions: number[] = [];

    // The ARAM: Mayhem flow offers a small champion subset instead of the full pool.
    subsetChampions: number[] = [];

    searchTerm = "";

    // Champion tapped but not yet confirmed by a session update, so the tap is visible immediately.
    pendingChampion = 0;

    created() {
        // Observe the list of pickable and bannable champions. The list is sorted by name.
        this.$root.observe("/lol-champ-select/v1/pickable-champion-ids", result => {
            if (result.status === 200 && Array.isArray(result.content)) {
                this.pickableChampions = result.content.filter((id: number) => typeof id === "number");
            }
        });

        this.$root.observe("/lol-champ-select/v1/bannable-champion-ids", result => {
            if (result.status === 200 && Array.isArray(result.content)) {
                this.bannableChampions = result.content.filter((id: number) => typeof id === "number");
            }
        });

        this.$root.observe("/lol-lobby-team-builder/champ-select/v1/subset-champion-list", result => {
            this.subsetChampions = result.status === 200 && Array.isArray(result.content)
                ? result.content.filter((id: number) => typeof id === "number")
                : [];
        });
    }

    mounted() {
        (<any>this.$refs.searchInput).addEventListener("focus", () => {
            document.body.classList.add("in-input");
        });

        (<any>this.$refs.searchInput).addEventListener("blur", () => {
            document.body.classList.remove("in-input");
        });
    }

    destroyed() {
        this.$root.unobserve("/lol-champ-select/v1/pickable-champion-ids");
        this.$root.unobserve("/lol-champ-select/v1/bannable-champion-ids");
        this.$root.unobserve("/lol-lobby-team-builder/champ-select/v1/subset-champion-list");
    }

    /**
     * @returns the list of champion ids currently "selectable"
     */
    get selectableChampions(): number[] {
        if (!this.state) return [];

        // Ignores case and punctuation, so "kaisa" finds Kai'Sa and "chogath" finds Cho'Gath.
        const query = this.searchTerm;
        const matches = (id: number) => {
            const champion = this.$parent.championDetails[id];
            return !!champion && matchesSearch(query, champion.name, champion.id, String(id));
        };

        // ARAM: Mayhem offers a subset directly; bans do not filter that subset.
        if (this.subsetChampions.length > 0) {
            return this.subsetChampions
                .filter(matches)
                .sort((a, b) => this.$parent.championDetails[a].name.localeCompare(this.$parent.championDetails[b].name));
        }

        const isCurrentlyBanning = this.$parent.currentTurn && this.$parent.currentTurn.filter(x => x.type === "ban" && x.actorCellId === this.state.localPlayerCellId && !x.completed).length > 0;

        const allActions = (<ChampSelectAction[]>[]).concat(...this.state.actions);
        const bannedChamps = allActions.filter(x => x.type === "ban" && x.completed).map(x => x.championId);
        // The client's lists can hold placeholders: during your own ban turn bannable-champion-ids is
        // just [-1] ("no ban"), and the full list only comes back after you ban. Ignore those ids, and
        // without any real ones fall back to every Summoner's Rift champion (you can ban champions you
        // do not own); the client still validates the action. Mode-only copies (ids 10000+) are left out.
        const clientSelectable = (isCurrentlyBanning ? this.bannableChampions : this.pickableChampions).filter(id => id > 0);
        const allChampions = Object.keys(this.$parent.championDetails).map(Number).filter(id => id > 0 && id < 10000);
        const selectable = (clientSelectable.length ? clientSelectable : allChampions)
            .filter(x => bannedChamps.indexOf(x) === -1);

        const champions = selectable
            .filter(matches)
            .sort((a, b) => this.$parent.championDetails[a].name.localeCompare(this.$parent.championDetails[b].name));

        // Arena offers Bravery (a random champion for bonus gold) as the first choice when picking.
        if (this.$parent.isArena && !isCurrentlyBanning && matches(BRAVERY_CHAMPION_ID)) champions.unshift(BRAVERY_CHAMPION_ID);
        // Arena bans can be skipped: "None" is pinned first, as in the League client.
        if (this.$parent.isArena && isCurrentlyBanning && matches(NO_BAN_CHAMPION_ID)) champions.unshift(NO_BAN_CHAMPION_ID);
        return champions;
    }

    /** Starts each step (declare, ban, pick) with an empty search, so old text does not hide champions. */
    @Watch("header")
    headerChanged() {
        this.searchTerm = "";
        this.pendingChampion = 0;
    }

    /**
     * @returns the header shown at the top of the prompt
     */
    get header(): string {
        const act = this.$parent.getActions(this.state.localPlayer);
        if (!act && this.firstUncompletedPickAction) return "Declare Your Champion!";
        if (!act || act.type !== "ban") return "Pick a Champion";
        return "Ban a Champion";
    }

    /**
     * @returns the type of the finish button
     */
    get buttonType(): string {
        const act = this.$parent.getActions(this.state.localPlayer);
        if (!act || act.type !== "ban") return "confirm";
        return "deny";
    }

    /**
     * @returns the text of the finish button
     */
    get buttonText(): string {
        const act = this.$parent.getActions(this.state.localPlayer);
        if (!act || act.type !== "ban") return "Pick!";
        return "Ban!";
    }

    /**
     * @returns if we can complete the current action (e.g. lock in or ban)
     */
    get canCompleteAction(): boolean {
        const act = this.$parent.getActions(this.state.localPlayer);
        return !!(act && !act.completed && (this.pendingChampion || act.championId));
    }

    /**
     * @returns the id of the champion currently selected or hovered
     */
    get selectedChampion(): number {
        if (this.pendingChampion) return this.pendingChampion;

        const act = this.$parent.getActions(this.state.localPlayer);
        if (act) return act.championId;

        const firstUncompletedPick = this.firstUncompletedPickAction;
        if (firstUncompletedPick) return firstUncompletedPick.championId;

        return 0;
    }

    /**
     * Gets the first uncompleted pick action for the current player,
     * or undefined if there is no such action.
     */
    get firstUncompletedPickAction(): ChampSelectAction | undefined {
        const allActions: ChampSelectAction[] = Array.prototype.concat(...this.state.actions);
        return allActions.filter(x => x.type === "pick" && x.actorCellId === this.state.localPlayerCellId && !x.completed)[0];
    }

    /**
     * Selects the specified champion for the current action.
     */
    selectChampion(championId: number) {
        // Use the action that is live right now; otherwise hover (declare intent on) our next pick.
        const act = this.$parent.getActions(this.state.localPlayer) || this.firstUncompletedPickAction;
        if (!act) {
            this.$root.showNotification("You have no pick or ban to make right now.");
            return;
        }

        this.pendingChampion = championId;
        this.$root.request("/lol-champ-select/v1/session/actions/" + act.id, "PATCH", JSON.stringify({ championId })).then(result => {
            if (this.pendingChampion === championId) this.pendingChampion = 0;
            this.reportFailure(result, "Could not select that champion");
        });
    }

    /**
     * Hovers the specified champion, by changing the champion of
     * the first uncompleted pick action for the current player.
     * Does nothing if there is no action to pick for.
     */
    hoverChampion(championId: number) {
        this.selectChampion(championId);
    }

    /**
     * Completes the current action and dismisses the picker.
     */
    completeAction() {
        const act = this.$parent.getActions(this.state.localPlayer);
        if (!act) return;
        this.$root.request("/lol-champ-select/v1/session/actions/" + act.id, "PATCH", JSON.stringify({
            championId: this.pendingChampion || act.championId,
            completed: true
        })).then(result => this.reportFailure(result, "Could not lock in"));
        this.$emit("close");
    }

    /** Shows the League client's error message when a champion select request is rejected. */
    private reportFailure(result: { status: number, content: any }, prefix: string) {
        if (result.status >= 200 && result.status < 300) return;
        const reason = result.content && typeof result.content.message === "string" ? result.content.message : "error " + result.status;
        this.$root.showNotification(prefix + ": " + reason);
    }

    /**
     * @returns the path to the icon of the specified champion
     */
    getChampionImage(id: number) {
        if (!this.$parent.championDetails[id]) return "";

        return this.$parent.getChampionImage(id) || OFFLINE_ICON;
    }

    /**
     * @returns the name for the specified champion
     */
    championName(id: number) {
        const entry = this.$parent.championDetails[id];
        return entry ? entry.name : "???";
    }
}
