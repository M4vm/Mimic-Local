import Vue from "vue";
import Component from "vue-class-component";
import Root, { Result } from "../root/root";
import { mapBackground, Role } from "../../constants";

import LobbyMemberComponent from "./lobby-member.vue";
import RolePicker from "./role-picker.vue";
import InviteOverlay from "./invite-overlay.vue";
import CreateLobby from "./create-lobby.vue";
import SlotEditor from "./slot-editor.vue";
import CustomTeams from "./custom-teams.vue";
import ArenaTeams from "./arena-teams.vue";
import { ARENA_GAME_MODE } from "./arena-teams";
import { CustomParticipant } from "./custom-teams";
import { PlayerSlot } from "./slot-editor";
import { QueueState } from "../queue/queue";
import { summonerName } from "../../util/summoner";

/**
 * Represents a member of the lobby. The summoner
 * property is manually fetched by us, and not a part
 * of the original payload.
 */
export interface LobbyMember {
    summoner: { displayName: string, gameName?: string, tagLine?: string, profileIconId: number };
    // Present directly on current LCU lobby members.
    summonerName?: string;
    summonerIconId?: number;
    allowedInviteOthers: boolean;
    summonerId: number;
    isLeader: boolean;
    isLocalMember: boolean;
    firstPositionPreference: Role;
    secondPositionPreference: Role;

    // Swiftplay picks: two roles, each with a champion, skin, runes and summoner spells.
    playerSlots?: PlayerSlot[];

    // Arena: the member's team and seat, both from 1; 0 or null when not on a team.
    subteamIndex?: number | null;
    intraSubteamPosition?: number | null;
}

/**
 * Represents a (pending) invitation to the current lobby.
 */
export interface InvitationMetadata {
    id: string;
    state: "Pending" | "Declined" | "Accepted" | "Kicked";
    toSummonerId: number;
    toSummoner: { displayName: string, profileIconId?: number }; // Loaded manually.
}

/**
 * Represents a lobby. Note that this is a non-exhaustive
 * list of properties that only contain the ones we are using.
 */
export interface LobbyState {
    gameConfig: {
        queueId: number;
        mapId: number;
        showPositionSelector: boolean;
        showQuickPlaySlotSelection?: boolean; // Swiftplay
        gameMode: string;
        maxLobbySize: number;

        // Custom games: two teams and spectators instead of one party.
        isCustom?: boolean;
        maxTeamSize?: number;
        maxLobbySpectatorCount?: number;
        customLobbyName?: string;
        customTeam100?: CustomParticipant[];
        customTeam200?: CustomParticipant[];
        customSpectators?: CustomParticipant[];
    };
    canStartActivity: boolean;
    localMember: LobbyMember;
    members: LobbyMember[];
    invitations: InvitationMetadata[];
}

@Component({
    components: {
        lobbyMember: LobbyMemberComponent,
        rolePicker: RolePicker,
        lobbyInvites: InviteOverlay,
        createLobby: CreateLobby,
        slotEditor: SlotEditor,
        customTeams: CustomTeams,
        arenaTeams: ArenaTeams
    }
})
export default class Lobby extends Vue {
    $root: Root;

    state: LobbyState | null = null;
    matchmakingState: QueueState | null = null;

    queueName = "";
    mapName = "";

    showingRolePicker = false;
    pickingFirstRole = false;

    showingInvites = false;

    // The Swiftplay pick being edited, or -1.
    editingSlot = -1;
    creatingLobby = false;

    // Counts lobby updates, so a slow older one never overwrites a newer one.
    lobbyUpdate = 0;

    mounted() {
        // Start observing the lobby.
        this.$root.observe("/lol-lobby/v2/lobby", this.handleLobbyChange.bind(this));

        // Observe matchmaking state for queue dodge timer.
        this.$root.observe("/lol-matchmaking/v1/search", result => {
            this.matchmakingState = result.status === 200 ? result.content : null;
        });
    }

    /**
     * Handles a change to the /lol-lobby/v1/lobby endpoint. Loads
     * summoner information, then delegates diff computing to Vue.
     *
     * Note: this cannot be an arrow function and instead needs to be bound. To quote vue-class-component:
     * "vue-class-component collects class properties as Vue instance data by instantiating the original
     * constructor under the hood. While we can define instance data like native class manner, we sometimes
     * need to know how it works. For example, if you define an arrow function as a class property and access
     * this in it, it will not work. This is because this is just a proxy object to Vue instance when
     * initializing class properties."
     */
    handleLobbyChange = async function(this: Lobby, result: Result) {
        // Lookups below take a while, so a newer update can finish first. Only the newest one is applied.
        const update = ++this.lobbyUpdate;

        if (result.status !== 200) {
            this.state = null;
            this.creatingLobby = false;
            return;
        }

        // Load summoner info.
        const state: LobbyState = result.content;
        for (const member of state.members) {
            member.isLocalMember = false;
            const summoner = (await this.$root.request("/lol-summoner/v1/summoners/" + member.summonerId)).content || {};
            // displayName is empty since Riot IDs; normalize it so every view shows the Riot ID name.
            summoner.displayName = summonerName(summoner, summonerName(member));
            member.summoner = summoner;
        }

        for (const invite of state.invitations) {
            const toSummoner = (await this.$root.request("/lol-summoner/v1/summoners/" + invite.toSummonerId)).content || {};
            toSummoner.displayName = summonerName(toSummoner, summonerName(invite, "Invited player"));
            invite.toSummoner = toSummoner;
        }

        // Update localMember to also contain the summoner.
        state.localMember = state.members.filter(x => x.summonerId === state.localMember.summonerId)[0];
        state.localMember.isLocalMember = true;

        // Load queue/map info.
        const queueInfo = await this.$root.request("/lol-game-queues/v1/queues/" + state.gameConfig.queueId);
        const mapInfo = await this.$root.request("/lol-maps/v1/map/" + state.gameConfig.mapId);

        // A newer update arrived while this one was loading: drop this one so it can't bring back an old lobby.
        if (update !== this.lobbyUpdate) return;

        this.queueName = (queueInfo.content || {}).description || "";
        this.mapName = (mapInfo.content || {}).name || "";

        // Propagate changes.
        this.state = state;
    };

    /**
     * @returns subtitle shown in the lobby view, detailing queue and map
     */
    get lobbySubtitle(): string {
        if (!this.state) return "";
        return (this.queueName || "Unknown Queue") + " - " + (this.mapName || "Unknown Map");
    }

    /**
     * @returns the background image for the current map
     */
    get backgroundImage(): string {
        if (!this.state) return "";
        return mapBackground(this.state.gameConfig.mapId);
    }

    /**
     * @returns the lobby members, with the current user on top.
     */
    get lobbyMembers(): LobbyMember[] {
        if (!this.state) return [];
        return [this.state.localMember, ...(this.state.members.filter(x => x !== this.state!!.localMember))];
    }

    /**
     * @returns if the invite prompt should be shown
     */
    get showInvitePrompt(): boolean {
        if (!this.state) return false;
        return this.state.localMember.allowedInviteOthers;
    }

    /**
     * @returns the current queue dodge timer, or -1 if there is none
     */
    get queueDodgeTime(): number {
        if (!this.matchmakingState) return -1;
        return this.matchmakingState.errors.reduce((p, c) => c.penaltyTimeRemaining > p ? c.penaltyTimeRemaining : p, -1);
    }

    /**
     * @returns if the website is currently running in "standalone" mode (e.g. added to homescreen)
     */
    get isStandalone(): boolean {
        return !!((<any>navigator).standalone || window.matchMedia('(display-mode: standalone)').matches);
    }

    /**
     * @returns whether or not we can trigger a prompt for the user to add this application to their homescreen (android only)
     */
    get canTriggerHomescreenPrompt(): boolean {
        return !!((<any>window).installPrompt);
    }

    /**
     * Triggers the Android install prompt for the user to add the current app to their homescreen.
     */
    triggerInstallPrompt() {
        if (!this.canTriggerHomescreenPrompt) return;

        (<any>window).installPrompt.prompt();
    }

    /**
     * Confirms if the user wants to leave the lobby, then leaves if neccessary.
     * If the underlying call fails, this will simply do nothing and leave the user in the lobby.
     */
    leaveLobby() {
        if (confirm("Leave the lobby? You cannot rejoin unless you are invited again.")) {
            this.$root.request("/lol-lobby/v2/lobby", "DELETE");
        }
    }

    /**
     * Promotes the specified member to lobby owner, after prompting.
     */
    promoteMember(member: LobbyMember) {
        if (confirm("Promote " + member.summoner.displayName + " to lobby owner?")) {
            this.$root.request("/lol-lobby/v2/lobby/members/" + member.summonerId + "/promote", "POST");
        }
    }

    /**
     * Toggles inviting for the specified member.
     */
    toggleInvite(member: LobbyMember) {
        this.$root.request("/lol-lobby/v2/lobby/members/" + member.summonerId + (member.allowedInviteOthers ? "/revoke-invite" : "/grant-invite"), "POST");
    }

    /**
     * Kicks the specified member after confirming the users intent.
     */
    kickMember(member: LobbyMember) {
        if (confirm("Kick " + member.summoner.displayName + " from the lobby?")) {
            this.$root.request("/lol-lobby/v2/lobby/members/" + member.summonerId + "/kick", "POST");
        }
    }

    /**
     * Shows the role picker.
     */
    showRolePicker(firstRole: boolean) {
        this.showingRolePicker = true;
        this.pickingFirstRole = firstRole;
    }

    /**
     * Invoked from the role picker, updates the user with the new roles.
     */
    updateRoles(newRoles: any) {
        // Custom games take one role; the client stores FILL as the second, as its own picker does.
        if (this.isCustom) {
            const first = newRoles.firstPreference;
            newRoles = { firstPreference: first, secondPreference: first === "FILL" ? "UNSELECTED" : "FILL" };
        }
        this.$root.request("/lol-lobby/v2/lobby/members/localMember/position-preferences", "PUT", JSON.stringify(newRoles));
        this.showingRolePicker = false;
    }

    /** @returns whether this is a custom game lobby */
    get isCustom(): boolean {
        return !!(this.state && this.state.gameConfig.isCustom);
    }

    /** @returns whether this is an Arena matchmaking lobby, which splits players into small teams */
    get isArena(): boolean {
        return !!(this.state && !this.state.gameConfig.isCustom && this.state.gameConfig.gameMode === ARENA_GAME_MODE);
    }

    // True while a custom game start request is on its way.
    startingCustom = false;

    /**
     * Starts a custom game's champion select. Only the lobby owner can do this.
     */
    startCustomGame() {
        if (this.startingCustom) return;
        this.startingCustom = true;
        this.$root.request("/lol-lobby/v1/lobby/custom/start-champ-select", "POST").then(result => {
            this.startingCustom = false;
            const failed = result.status >= 300 || (result.content && result.content.success === false);
            if (!failed) return;
            const reason = result.content && result.content.message ? result.content.message
                : result.content && result.content.failedPlayers && result.content.failedPlayers.length
                    ? "some players can't play yet" : "error " + result.status;
            this.$root.showNotification("Could not start the game: " + reason);
        });
    }

    /**
     * Joins the matchmaking queue with the current party.
     */
    joinMatchmaking() {
        this.$root.request("/lol-lobby/v2/lobby/matchmaking/search", "POST");
    }

    /**
     * @returns whether the party is currently searching for a match
     */
    get isSearching(): boolean {
        return !!(this.matchmakingState && this.matchmakingState.isCurrentlyInQueue);
    }

    /**
     * Stops searching for a match. The party stays together in the lobby.
     */
    cancelMatchmaking() {
        this.$root.request("/lol-lobby/v2/lobby/matchmaking/search", "DELETE");
    }

    /**
     * Formats the provided number of seconds into a XX:YY format.
     */
    formatSeconds(secs: number) {
        return (Math.floor(secs / 60)) + ":" + ("00" + (Math.round(secs) % 60).toFixed(0)).slice(-2);
    }
}