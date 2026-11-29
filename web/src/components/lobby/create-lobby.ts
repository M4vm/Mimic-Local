import Vue from "vue";
import Component from "vue-class-component";
import Root from "../root/root";
import { GAMEMODE_NAMES } from "@/constants";

/**
 * Represents a game queue. These are shown based on availability and category.
 */
interface GameQueue {
    category: string;
    gameMode: string;
    description: string;
    id: number;
    queueAvailability: string;
    mapId: number;
    numPlayersPerTeam?: number;
    gameTypeConfig?: { id: number };
}

// Map names for custom game types, which the client describes only by queue name.
const CUSTOM_MAP_NAMES: { [mapId: number]: string } = {
    11: "Summoner's Rift",
    12: "Howling Abyss",
    453: "League Classic"
};

type MappedQueueList = { [key: string]: GameQueue[] };

// Arena's game mode name in the client.
const ARENA_GAME_MODE = "CHERRY";

// Available queues the client leaves out of EnabledGameQueues but that we still offer.
const ENABLED_QUEUE_EXCEPTIONS = [
    480,  // Swiftplay
    710,  // Ranked 5s
    2400  // ARAM: Mayhem
];

// Game modes that are listed under another mode's section on the same map.
const SECTION_ALIASES: { [section: string]: string } = {
    "11-SWIFTPLAY": "11-CLASSIC", // Swiftplay under Summoner's Rift
    "12-KIWI": "12-ARAM"          // ARAM: Mayhem under ARAM
};

// Maps that are not offered at all.
const HIDDEN_MAPS = [
    22 // Teamfight Tactics
];

// Explicit queue order within a section; queues not listed fall back to the client's default order.
const QUEUE_ORDER = [
    480, 400, 420, 440, 710, // Summoner's Rift: Swiftplay, Draft, Ranked Solo/Duo, Ranked Flex, Ranked 5s
    450, 2400                // ARAM, ARAM: Mayhem
];

/**
 * Quick note: All the logic for displaying which queues where is ripped directly from
 * the League client. If the logic seems dodgy or spaghetti, you know who to blame. <3
 *
 * Note that we only show PVP modes. Adding in a tabbing system for the few people that
 * do bots is a bit excessive, especially considering the slow queue time. Maybe if people
 * show interest.
 */
@Component({ })
export default class CreateLobby extends Vue {
    $root: Root;

    iconPaths: { [key: string]: string } = {};
    enabledGameQueues: number[] = [];
    defaultGameQueues: number[] = [];
    queues: GameQueue[] = [];

    selectedSection = "";
    selectedQueueId = 0;

    // "queue" for matchmaking lobbies, "custom" for custom games.
    mode = "queue";
    customMapId = 0;
    customQueueId = 0;
    customName = "";
    customPassword = "";

    created() {
        // Prepare icon paths.
        // Note that even though promises are used, these all resolve synchronously.
        for (const map of ["sr", "ha", "tt", "tft", "rgm"]) {
            import(/* webpackMode: "eager" */ `../../static/maps/${map}-default.png`).then(result => {
                this.iconPaths[map + "-default"] = result.default;
            });

            import(/* webpackMode: "eager" */ `../../static/maps/${map}-active.png`).then(result => {
                this.iconPaths[map + "-active"] = result.default;
            });
        }
    }

    mounted() {
        // Helper function to return to the first queue of the first map if
        // the set of available queues changes. This is easier than diffing and
        // checking if the current queue is still available, and it is very
        // unlikely that queues will change while the user is active anyway.
        const resetCurrentSelection = () => {
            if (!this.sections.length) {
                this.selectedSection = "";
                this.selectedQueueId = 0;
                return;
            }

            // Queues changed, update
            this.selectedSection = this.sections[0];
            this.selectedQueueId = this.availableQueues[this.selectedSection][0].id;
        };

        // Observe enabled and default game queues.
        this.$root.observe("/lol-platform-config/v1/namespaces/LcuSocial/EnabledGameQueues", data => {
            this.enabledGameQueues = data.status === 200 ? data.content.split(",").map((x: string) => +x) : [];
            resetCurrentSelection();
        });

        // Observe enabled and default game queues.
        this.$root.observe("/lol-platform-config/v1/namespaces/LcuSocial/DefaultGameQueues", data => {
            this.defaultGameQueues = data.status === 200 ? data.content.split(",").map((x: string) => +x) : [];
            resetCurrentSelection();
        });

        // Update queue maps.
        this.$root.observe("/lol-game-queues/v1/queues", data => {
            this.queues = data.status === 200 ? data.content : [];
            resetCurrentSelection();
        });
    }

    /**
     * Sorts queues by mapId-gameMode, limited to only the queues that are actually
     * available. Also only recomputed if its dependencies change.
     */
    get availableQueues(): MappedQueueList {
        const ret: MappedQueueList = {};

        // Collect queues.
        for (const queue of this.queues) {
            if (queue.category !== "PvP") continue; // only render pvp queues
            if (HIDDEN_MAPS.includes(queue.mapId)) continue;
            // Arena's current queue (e.g. 1750, Arena 3x6) is often missing from EnabledGameQueues,
            // which still lists retired Arena queues, so any available Arena queue is offered.
            const isArena = queue.gameMode === ARENA_GAME_MODE;
            if (queue.queueAvailability !== "Available"
                || (!isArena && !this.enabledGameQueues.includes(queue.id) && !ENABLED_QUEUE_EXCEPTIONS.includes(queue.id))) continue;

            const ownSection = queue.mapId + "-" + queue.gameMode;
            const key = SECTION_ALIASES[ownSection] || ownSection;
            if (!ret[key]) ret[key] = [];

            ret[key].push(queue);
        }

        // Sort queues on whether they appear in the defaults list, and if yes where.
        for (const queues of Object.values(ret)) {
            queues.sort((a, b) => {
                const aOrder = QUEUE_ORDER.indexOf(a.id);
                const bOrder = QUEUE_ORDER.indexOf(b.id);
                if (aOrder !== -1 && bOrder !== -1) return aOrder - bOrder;
                if (aOrder !== -1) return -1;
                if (bOrder !== -1) return 1;

                const aDefaultIndex = this.defaultGameQueues.indexOf(a.id);
                const bDefaultIndex = this.defaultGameQueues.indexOf(b.id);

                if (aDefaultIndex !== -1) {
                    if (bDefaultIndex !== -1) {
                        // Both are in the defaults, return the one that appears earlier.
                        return aDefaultIndex - bDefaultIndex;
                    }

                    // Only a appears in the defaults, so it should go first.
                    return -1;
                }

                // Only b appears in the deffaults, so it should go first.
                if (bDefaultIndex !== -1) {
                    return 1;
                }

                // Neither are in the defaults, we don't care about the order.
                return 0;
            });
        }

        return ret;
    }

    /**
     * Sorts the available sections (mapId-gamemode) by the order in which they should
     * appear on the screen.
     */
    get sections(): string[] {
        return Object.keys(this.availableQueues).sort((a, b) => {
            const [aMap, aGameMode] = a.split("-");
            const [bMap, bGameMode] = b.split("-");

            // First, prefer map 11 (rift) over anything else.
            if (aMap === "11" && bMap !== "11") return -1;
            if (bMap === "11") return 1;

            // Then, prefer classic over anything other.
            if (aGameMode === "CLASSIC" && bGameMode !== "CLASSIC") return -1;
            if (bGameMode === "CLASSIC") return 1;

            // Finally, prefer ARAM over anything else.
            if (aGameMode === "ARAM" && bGameMode !== "ARAM") return -1;
            if (bGameMode === "ARAM") return 1;

            // Else, return 0.
            return 0;
        });
    }

    /**
     * Selects the specified section, setting the current queue to
     * the first option within the specified section.
     */
    selectSection(section: string) {
        this.selectedSection = section;
        this.selectedQueueId = this.availableQueues[section][0].id;
    }

    /**
     * @returns the url to the map icon for the specified section
     */
    sectionIcon(section: string, extra: string) {
        const mapName = (<any>{
            "10-CLASSIC": "tt",
            "11-CLASSIC": "sr",
            "12-ARAM": "ha",
            "12-KIWI": "ha",
            "22-TFT": "tft"
        })[section] || "rgm";

        return this.iconPaths[mapName + "-" + extra];
    }

    /**
     * Custom game types the client offers, Summoner's Rift first. Current clients create custom
     * games through these dedicated queues; without a queue id the client answers INVALID_LOBBY.
     */
    get customQueues(): GameQueue[] {
        const mapOrder = [11, 12, 453];
        return this.queues
            .filter(q => q.category === "Custom" && q.queueAvailability === "Available" && q.description
                && !HIDDEN_MAPS.includes(q.mapId))
            .sort((a, b) => {
                const am = mapOrder.indexOf(a.mapId), bm = mapOrder.indexOf(b.mapId);
                return (am === -1 ? 99 : am) - (bm === -1 ? 99 : bm) || a.id - b.id;
            });
    }

    /** @returns the maps that have custom games, as tabs: Summoner's Rift, Howling Abyss, then others */
    get customMaps(): number[] {
        const maps: number[] = [];
        this.customQueues.forEach(q => maps.indexOf(q.mapId) === -1 && maps.push(q.mapId));
        return maps;
    }

    /** @returns the custom game types on the selected map */
    get customQueuesForMap(): GameQueue[] {
        return this.customQueues.filter(q => q.mapId === this.customMapId);
    }

    get customMapTitle(): string {
        return CUSTOM_MAP_NAMES[this.customMapId] || (this.customMapId ? "Rotating Game Mode" : "");
    }

    /** @returns the tab icon for a custom game map, matching the matchmaking tabs */
    customMapIcon(mapId: number, extra: string): string {
        const name = mapId === 11 ? "sr" : mapId === 12 ? "ha" : "rgm";
        return this.iconPaths[name + "-" + extra];
    }

    /**
     * @returns the game type without the map and "Custom" the client puts in the queue name,
     * e.g. "SR Draft Pick Custom" becomes "Draft Pick" under the Summoner's Rift tab
     */
    gameTypeName(queue: GameQueue): string {
        const name = queue.description
            .replace(/^(SR|Howling Abyss)\s+/i, "")
            .replace(/\s+Custom$/i, "")
            .trim();
        // Howling Abyss names say just "Blind" or "Draft"; match the Summoner's Rift wording.
        if (/^(Blind|Draft)$/i.test(name)) return name + " Pick";
        return name || queue.description;
    }

    /** Selects a custom game map tab and its first game type. */
    selectCustomMap(mapId: number) {
        this.customMapId = mapId;
        const first = this.customQueuesForMap[0];
        this.customQueueId = first ? first.id : 0;
    }

    /** Switches between matchmaking lobbies and custom games. */
    setMode(mode: string) {
        this.mode = mode;
        if (mode === "custom" && this.customMaps.indexOf(this.customMapId) === -1) {
            this.selectCustomMap(this.customMaps.length ? this.customMaps[0] : 0);
        }
    }

    /** Lets the name and password fields select text; the app blocks text selection elsewhere. */
    setTyping(typing: boolean) {
        document.body.classList.toggle("in-input", typing);
    }

    /**
     * Creates a lobby with the currently chosen queue, or a custom game lobby.
     */
    createLobby() {
        if (this.mode === "custom") {
            this.createCustomLobby();
            return;
        }

        this.$root.request("/lol-lobby/v2/lobby", "POST", JSON.stringify({
            queueId: this.selectedQueueId
        }));
    }

    private createCustomLobby() {
        const queue = this.customQueues.filter(q => q.id === this.customQueueId)[0];
        if (!queue) return;

        this.$root.request("/lol-lobby/v2/lobby", "POST", JSON.stringify({
            queueId: queue.id,
            isCustom: true,
            customGameLobby: {
                lobbyName: this.customName.trim() || "Mimic custom game",
                lobbyPassword: this.customPassword || null,
                configuration: {
                    gameMode: queue.gameMode,
                    mapId: queue.mapId,
                    mutators: { id: queue.gameTypeConfig ? queue.gameTypeConfig.id : 1 },
                    spectatorPolicy: "AllAllowed",
                    teamSize: queue.numPlayersPerTeam || 5
                }
            }
        })).then(result => {
            if (result.status >= 200 && result.status < 300) return;
            const reason = result.content && result.content.message ? result.content.message : "error " + result.status;
            this.$root.showNotification("Could not create the custom game: " + reason);
        });
    }

    /**
     * @returns the gamemode name for the currently selected section
     */
    get sectionTitle() {
        return GAMEMODE_NAMES[this.selectedSection.toLowerCase()] || "Rotating Game Mode";
    }
}
