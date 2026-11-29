import Vue from "vue";
import Root, { Result } from "../root/root";
import { Component } from "vue-property-decorator";
import { mapBackground, Role, OFFLINE_ICON } from "@/constants";
import { summonerName } from "@/util/summoner";

import Timer from "./timer.vue";
import Members from "./members.vue";
import PlayerSettings from "./player-settings.vue";
import SummonerPicker from "./summoner-picker.vue";
import ChampionPicker from "./champion-picker.vue";
import RuneEditor from "./rune-editor.vue";
import Bench from "./bench.vue";
import SkinPicker from "./skin-picker.vue";

import { loadRuneTrees } from "@/util/runes";
import MagicBackground from "../../static/magic-background.jpg";
import BraveryIcon from "../../static/bravery.png";
import NoBanIcon from "../../static/no-ban.png";

// Arena's Bravery option: the client picks a random champion for you, for bonus gold.
export const BRAVERY_CHAMPION_ID = -3;

// "None": ban nothing. The client offers it first in the ban list.
export const NO_BAN_CHAMPION_ID = -1;

// Arena queues with teams of three, from the League client's champion select (others use pairs).
const ARENA_TRIO_QUEUES = [1740, 1750, 1751, 1753, 1756, 1759, 1762, 1765];

export interface ChampSelectMember {
    assignedPosition: Role | ""; // blind pick has no role
    playerType: string; // either PLAYER or BOT
    cellId: number;
    championId: number;
    championPickIntent: number;
    selectedSkinId: number;
    displayName: string;
    summonerId: number;
    spell1Id: number;
    spell2Id: number;
    team: number;

    // added manually
    isFriendly: boolean;
}

/** A possible swap or trade with one teammate. */
export interface SwapContract {
    id: number;
    cellId: number;
    // AVAILABLE: can be requested. SENT: we asked, waiting. RECEIVED: they asked us.
    // BUSY / INVALID: not possible right now. ACCEPTED / DECLINED / CANCELLED: finished.
    state: "AVAILABLE" | "SENT" | "RECEIVED" | "BUSY" | "INVALID" | "ACCEPTED" | "DECLINED" | "CANCELLED";
}

export interface ChampSelectAction {
    id: number;
    actorCellId: number;
    championId: number;
    completed: boolean;
    isInProgress?: boolean; // present in current LCU builds
    type: "ban" | "pick" | "ten_bans_reveal"; // might be more types, only these two are used in conventional queues
}

// A 'turn' is simply an array of actions that happen at the same time.
// In blind pick, this is all the players picking. In draft pick, every
// turn only contains a single action (since no players pick at the same time).
export type ChampSelectTurn = ChampSelectAction[];

export interface ChampSelectTimer {
    phase: "PLANNING" | "BAN_PICK" | "FINALIZATION" | "GAME_STARTING"; // might be more
    isInfinite: boolean;
    adjustedTimeLeftInPhase: number; // time left in ms
    totalTimeInPhase?: number; // length of the phase in ms

    // Added manually: Date.now() at which the phase ends, measured when the update arrived.
    endsAt?: number;
}

export interface ChampSelectState {
    actions: ChampSelectTurn[];

    localPlayerCellId: number;
    localPlayer: ChampSelectMember; // added manually, not actually in the payload

    myTeam: ChampSelectMember[];
    theirTeam: ChampSelectMember[];

    timer: ChampSelectTimer;
    trades: SwapContract[];

    // Requests to swap roles or pick order with a teammate (cellId), one entry per teammate.
    positionSwaps?: SwapContract[];
    pickOrderSwaps?: SwapContract[];

    benchEnabled: boolean;
    benchChampions: { championId: number }[];
}

export interface GameflowState {
    map: { id: number };
    gameData: {
        queue: {
            id?: number;
            gameMode: string;
            gameTypeConfig: {
                reroll: boolean;
            };
        };
    }
}

export interface RerollState {
    numberOfRolls: number;
    maxRolls: number;
}

export interface RunePage {
    id: number;
    name: string;
    isEditable: boolean;
    isActive: boolean;
    order: number;
    primaryStyleId: number; // -1 if not selected
    subStyleId: number; // -1 if not selected
    selectedPerkIds: number[]; // 0 or not included if not selected
}

export interface SkinItem {
    championId: number;
    id: number;
    name: string;
    isBase: boolean;
    disabled: boolean;
    tilePath?: string;
    ownership: {
        owned: boolean
    };
}

@Component({
    components: {
        timer: Timer,
        members: Members,
        playerSettings: PlayerSettings,
        summonerPicker: SummonerPicker,
        championPicker: ChampionPicker,
        runeEditor: RuneEditor,
        bench: Bench,
        skinPicker: SkinPicker
    }
})
export default class ChampSelect extends Vue {
    $root: Root;

    state: ChampSelectState | null = null;
    gameflowState: GameflowState | null = null;
    rerollState: RerollState = { numberOfRolls: 0, maxRolls: 2 };

    runePages: RunePage[] = [];
    currentRunePage: RunePage | null = null;

    skins: SkinItem[] = [];
    skinsObserved = false;
    pickingSkin = false;

    // Counts champion select updates, so a slow older one never overwrites a newer one.
    champSelectUpdate = 0;

    // These two are used to map summoner/champion id -> data.
    championDetails: { [id: number]: { id: string, key: string, name: string, squarePortraitPath?: string, iconPath?: string } } = {};
    summonerSpellDetails: { [id: number]: { id: string, key: string, name: string, iconPath?: string } } = {};

    // Information for the summoner spell overlay.
    pickingSummonerSpell = false;
    pickingFirstSummonerSpell = false;

    // Information for the champion picker.
    pickingChampion = false;

    // Information for the rune editor.
    showingRuneOverlay = false;

    // Information for the reroll bench.
    showingBench = false;

    mounted() {
        this.loadStatic("champion.json").then(map => {
            // map to { id: data }
            const details: any = {};
            Object.keys(map.data || {}).forEach(x => Vue.set(details, +map.data[x].key, map.data[x]));
            // Named so Bravery shows up in search and next to players who chose it.
            Vue.set(details, BRAVERY_CHAMPION_ID, { id: "Bravery", key: String(BRAVERY_CHAMPION_ID), name: "Bravery" });
            Vue.set(details, NO_BAN_CHAMPION_ID, { id: "None", key: String(NO_BAN_CHAMPION_ID), name: "None" });
            this.championDetails = details;
        });

        this.loadStatic("summoner.json").then(map => {
            // map to { id: data }
            const details: any = {};
            Object.keys(map.data || {}).forEach(x => Vue.set(details, +map.data[x].key, map.data[x]));
            this.summonerSpellDetails = details;
        });

        // Start observing champion select.
        this.$root.observe("/lol-champ-select/v1/session", this.handleChampSelectChange.bind(this));

        // Keep track of reroll points for if we play ARAM.
        this.$root.observe("/lol-summoner/v1/current-summoner/rerollPoints", result => {
            this.rerollState = result.status === 200 ? result.content : { numberOfRolls: 0, maxRolls: 2 };
        });

        // Observe runes
        this.$root.observe("/lol-perks/v1/pages", response => {
            response.status === 200 && (this.runePages = response.content);
            response.status === 200 && (this.runePages.sort((a, b) => a.order - b.order));
        });

        this.$root.observe("/lol-perks/v1/currentpage", response => {
            this.currentRunePage = response.status === 200 ? response.content : null;

            // Update the isActive param if needed.
            if (this.currentRunePage) {
                this.runePages.forEach(x => x.isActive = x.id === this.currentRunePage!.id);
            }
        });
    }

    /**
     * Handles a change to the champion select and updates the state appropriately.
     * Note: this cannot be an arrow function for various changes. See the lobby component for more info.
     */
    handleChampSelectChange = async function(this: ChampSelect, result: Result) {
        // Name lookups below take a while, so a newer update can finish first. Only the newest one is applied.
        const update = ++this.champSelectUpdate;

        if (result.status !== 200) {
            this.state = null;
            return;
        }
        
        const newState: ChampSelectState = result.content;

        // Fix the phase end time now, before the name lookups below delay applying this update.
        if (newState.timer) {
            const left = typeof newState.timer.adjustedTimeLeftInPhase === "number" ? newState.timer.adjustedTimeLeftInPhase
                : typeof newState.timer.totalTimeInPhase === "number" ? newState.timer.totalTimeInPhase : 0;
            newState.timer.endsAt = Date.now() + Math.max(0, left);
        }

        newState.localPlayer = newState.myTeam.filter(x => x.cellId === newState.localPlayerCellId)[0];

        // If we haven't loaded skins before, do so now.
        // Observing also loads them right away; the flag keeps overlapping updates from observing twice.
        if (!this.skinsObserved) {
            this.skinsObserved = true;
            const url = `/lol-champions/v1/inventories/${newState.localPlayer.summonerId}/skins-minimal`;
            this.$root.observe(url, data => {
                this.skins = data.status === 200 && Array.isArray(data.content) ? data.content : [];
            });
        }

        // For everyone on our team, request their summoner name.
        await Promise.all(newState.myTeam.map(async mem => {
            if (mem.playerType === "BOT") {
                mem.displayName = (this.championDetails[mem.championId] || { name: "Unknown" }).name + " Bot";
            } else if (summonerName(mem, "")) {
                // Current LCU builds include the Riot ID (gameName) on champ select members.
                mem.displayName = summonerName(mem);
            } else {
                // Older builds: look the summoner up. displayName is empty since Riot IDs, so prefer gameName.
                const summ = mem.summonerId ? (await this.$root.request("/lol-summoner/v1/summoners/" + mem.summonerId)).content : null;
                mem.displayName = summonerName(summ, "Teammate");
            }
            mem.isFriendly = true;
        }));

        // A newer update arrived while this one was loading: drop this one so it can't show an old state.
        if (update !== this.champSelectUpdate) return;

        // Use enemy names when the client reveals them; otherwise give obfuscated names.
        newState.theirTeam.forEach((mem, idx) => {
            mem.displayName = summonerName(mem, "Summoner " + (idx + 1));
            mem.isFriendly = false;
        });

        // If we weren't in champ select before, fetch some data.
        if (!this.state) {
            // Gameflow, which contains information about the map and gamemode we are queued up for.
            this.$root.request("/lol-gameflow/v1/session").then(x => {
                x.status === 200 && (this.gameflowState = <GameflowState>x.content);
            });
        }

        const oldAction = this.state ? this.getActions(this.state.localPlayer) : undefined;
        const oldPhase = this.state ? this.state.timer.phase : "";
        this.state = newState;

        const newAction = this.getActions(this.state.localPlayer);
        // If we didn't have an action and have one now, or if the actions differ in id, present the champion picker.
        if ((!oldAction && newAction) || (newAction && oldAction && oldAction.id !== newAction.id)) {
            this.pickingChampion = true;
        }

        // Draft starts with planning: open the picker to declare (pre-pick) a champion, like the client.
        if (newState.timer.phase === "PLANNING" && oldPhase !== "PLANNING" && this.hasUncompletedPick(newState)) {
            this.pickingChampion = true;
        }
    };

    /**
     * @returns the map background for the current queue
     */
    get background(): string {
        if (!this.gameflowState) return "background-image: url(" + MagicBackground + ")";
        return mapBackground(this.gameflowState.map.id);
    }

    // TODO: Maybe unify the following two functions?
    /**
     * @returns the current turn happening, or null if no single turn is currently happening (pre and post picks)
     */
    get currentTurn(): ChampSelectTurn | null {
        if (!this.state || this.state.timer.phase !== "BAN_PICK") return null;
        // Find the first set of actions that has at least one not completed.
        return this.state.actions.filter(x => x.filter(y => !y.completed).length > 0)[0];
    }

    /**
     * @returns the next turn happening, or null if there is no next turn.
     */
    get nextTurn(): ChampSelectTurn | null {
        if (!this.state || this.state.timer.phase !== "BAN_PICK") return null;
        return this.state.actions.filter(x => x.filter(y => !y.completed).length > 0)[1];
    }

    /**
     * @returns the action in the current turn for the specified member, or null if the member can't do anything
     */
    getActions(member: ChampSelectMember, future = false): ChampSelectAction | null {
        if (!this.state) return null;

        // Bans and picks only happen in BAN_PICK. During PLANNING the client already flags the first
        // ban turn as in progress, which made the picker ban instead of declaring a champion.
        if (this.state.timer.phase !== "BAN_PICK") return null;

        // Current LCU builds flag the live action(s) with isInProgress. Prefer that: with simultaneous
        // bans (and blind pick), the "first unfinished turn" still contains our own completed action
        // while others are choosing, and PATCHing a completed action is rejected by the client.
        if (!future) {
            const all = (<ChampSelectAction[]>[]).concat(...this.state.actions);
            if (all.some(x => typeof x.isInProgress === "boolean")) {
                return all.filter(x => x.actorCellId === member.cellId && x.isInProgress && !x.completed)[0] || null;
            }
        }

        const turn = future ? this.nextTurn : this.currentTurn;
        return turn ? turn.filter(x => x.actorCellId === member.cellId && !x.completed)[0] || null : null;
    }

    /** @returns whether the local player still has a pick to make, so there is something to declare */
    private hasUncompletedPick(state: ChampSelectState): boolean {
        const all = (<ChampSelectAction[]>[]).concat(...state.actions);
        return all.some(x => x.type === "pick" && x.actorCellId === state.localPlayerCellId && !x.completed);
    }

    /**
     * @returns the member associated with the specified cellId
     */
    getMember(cellId: number): ChampSelectMember {
        if (!this.state) throw new Error("Shouldn't happen");
        return this.state.myTeam.filter(x => x.cellId === cellId)[0] || this.state.theirTeam.filter(x => x.cellId === cellId)[0];
    }

    /**
     * Selects the specified rune page, by setting its `current` property to true and calling the collections backend.
     */
    selectRunePage(event: Event) {
        const id = +(event.target as HTMLSelectElement).value;
        this.runePages.forEach(r => r.isActive = r.id === id);
        this.$root.request("/lol-perks/v1/currentpage", "PUT", "" + id);
    }

    /**
     * @returns whether the local summoner still needs to pick a champion or not
     */
    get hasLockedChampion(): boolean {
        return !!this.state // A state exists.
            && this.state.actions.filter(x => // and we cannot find a pick turn in which
                x.filter(y => // there exists an action...
                    y.actorCellId === this.state!.localPlayerCellId // by the current player
                    && y.type === "pick" // that has to pick a champion
                    && !y.completed // and hasn't been completed yet
                ).length > 0).length === 0;
    }

    /**
     * @returns whether everyone has picked their champion already
     */
    get hasEveryonePicked(): boolean {
        return !!this.state // A state exists.
            && this.state.actions.filter(x => // and we cannot find a pick turn in which
                x.filter(y => // there exists an action...
                    y.type === "pick" // that has to pick a champion
                    && !y.completed // and hasn't been completed yet
                ).length > 0).length === 0;
    }

    /** Load game metadata from the locally running League client's asset API. */
    public async loadStatic(filename: string): Promise<any> {
        const paths: { [name: string]: string } = {
            // The LCU serves the champion catalog as champion-summary.json; champions.json returns 400.
            "champion.json": "champion-summary.json",
            "summoner.json": "summoner-spells.json",
            "runesReforged.json": "perkstyles.json"
        };
        if (filename === "runesReforged.json") return this.loadRuneTrees();

        const result = await this.$root.request("/lol-game-data/assets/v1/" + (paths[filename] || filename));
        const content = result.status === 200 ? result.content : null;
        const collection = content && content.data && typeof content.data === "object" ? content.data : content;
        const rows = Array.isArray(collection) ? collection
            : content && Array.isArray(content.champions) ? content.champions
            : collection && typeof collection === "object" ? Object.keys(collection).map(key => collection[key]) : [];
        const data: any = {};
        rows.forEach((entry: any) => {
            if (!entry || !entry.name) return;
            const id = Number(entry.key != null ? entry.key : entry.id);
            if (Number.isSafeInteger(id) && id > 0) {
                data[entry.alias || String(entry.id)] = {
                    id: entry.alias || String(entry.id),
                    key: String(id),
                    name: entry.name,
                    iconPath: entry.iconPath || entry.squarePortraitPath,
                    squarePortraitPath: entry.squarePortraitPath
                };
            }
        });
        return { data };
    }

    /**
     * Builds the rune trees from the client's perkstyles.json and perks.json. Each style lists its
     * rows as bare perk ids ("perks"), so names and icons come from perks.json. The stat shard rows
     * (type kStatMod) are kept apart from the regular rows.
     */
    private loadRuneTrees(): Promise<any[]> {
        return loadRuneTrees(path => this.$root.request(path));
    }

    /** @returns the square portrait (as a data URL) for a champion, or "" while it loads or if unknown. */
    public getChampionImage(id: number): string {
        if (id === BRAVERY_CHAMPION_ID) return BraveryIcon;
        if (id === NO_BAN_CHAMPION_ID) return NoBanIcon;
        const champ = this.championDetails[id];
        if (!champ) return "";
        return this.getAssetImage(champ.squarePortraitPath || champ.iconPath || "");
    }

    /** @returns whether this champion select is for Arena, the only mode with Bravery */
    get isArena(): boolean {
        return !!(this.gameflowState && this.gameflowState.gameData.queue.gameMode === "CHERRY");
    }

    /** @returns players per Arena team: three in the trio queues (like Arena 3x6), two otherwise, as in the client */
    get arenaTeamSize(): number {
        const queueId = this.gameflowState ? this.gameflowState.gameData.queue.id : 0;
        return ARENA_TRIO_QUEUES.indexOf(queueId || 0) !== -1 ? 3 : 2;
    }

    /** @returns an inline background style showing the specified local League image, with a placeholder while it loads. */
    public assetBackground(image: string, extra = ""): string {
        return `background-image: url(${image || OFFLINE_ICON}); background-position: center 25%; ${extra}`;
    }

    /** Load a League image through the PC backend; LCU credentials stay server-side. */
    public getAssetImage(path: string): string {
        return this.$root.getAssetImage(path);
    }
}
