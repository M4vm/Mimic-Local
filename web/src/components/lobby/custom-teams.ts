import Vue from "vue";
import Root from "../root/root";
import { Component, Prop } from "vue-property-decorator";
import { LobbyState } from "./lobby";
import { OFFLINE_ICON, Role, roleImage, POSITION_NAMES } from "@/constants";
import { profileIconPath } from "@/util/summoner";

/** A player or bot in a custom game team, as listed in gameConfig.customTeam100/200 and customSpectators. */
export interface CustomParticipant {
    summonerId: number;
    summonerIconId?: number;
    summonerName?: string;
    isLeader: boolean;
    isBot: boolean;
    botChampionId?: number;
    botDifficulty?: string;
    firstPositionPreference?: string; // custom games use one role; the second is FILL
}

interface TeamRow {
    key: string;
    name: string;
    icon: string;
    isLeader: boolean;
    isMe: boolean;
    isBot: boolean;
    role: string;
}

// Values for POST /lol-lobby/v2/lobby/team/{team}; other spellings are rejected by the client.
type TeamKey = "TEAM1" | "TEAM2" | "SPECTATOR";

const BOT_DIFFICULTY: { [difficulty: string]: string } = {
    RSINTRO: "Intro", RSBEGINNER: "Beginner", RSINTERMEDIATE: "Intermediate",
    EASY: "Beginner", MEDIUM: "Intermediate", HARD: "Hard"
};

/**
 * The two teams of a custom game lobby with the spectators below, each with a button to join it.
 */
@Component
export default class CustomTeams extends Vue {
    $root: Root;

    @Prop()
    state: LobbyState;

    // The team being joined, while the request is on its way.
    joining: TeamKey | "" = "";

    /** @returns whether this custom game lets players choose a role */
    get showRoles(): boolean {
        return !!this.state.gameConfig.showPositionSelector;
    }

    /** @returns the role icon, or "" when there is none */
    roleIcon(role: string): string {
        return role && POSITION_NAMES[role] ? roleImage(<Role>role) : role === "UNSELECTED" ? roleImage("UNSELECTED") : "";
    }

    roleName(role: string): string {
        return POSITION_NAMES[role] || "No role";
    }

    get teamSize(): number {
        return this.state.gameConfig.maxTeamSize || 5;
    }

    get spectatorLimit(): number {
        return this.state.gameConfig.maxLobbySpectatorCount || 0;
    }

    get team1(): TeamRow[] {
        return this.rows(this.state.gameConfig.customTeam100);
    }

    get team2(): TeamRow[] {
        return this.rows(this.state.gameConfig.customTeam200);
    }

    get spectators(): TeamRow[] {
        return this.rows(this.state.gameConfig.customSpectators);
    }

    /** @returns which team the local player is on */
    get myTeam(): TeamKey | "" {
        if (this.team1.some(x => x.isMe)) return "TEAM1";
        if (this.team2.some(x => x.isMe)) return "TEAM2";
        if (this.spectators.some(x => x.isMe)) return "SPECTATOR";
        return "";
    }

    /** @returns whether the local player can move to the team */
    canJoin(team: TeamKey): boolean {
        if (this.myTeam === team || this.joining) return false;
        if (team === "SPECTATOR") return this.spectators.length < this.spectatorLimit;
        return (team === "TEAM1" ? this.team1 : this.team2).length < this.teamSize;
    }

    /** @returns the empty places left on a team, to show as empty rows */
    emptySlots(rows: TeamRow[]): number {
        return Math.max(0, this.teamSize - rows.length);
    }

    /** Moves the local player to the team. */
    join(team: TeamKey) {
        if (!this.canJoin(team)) return;
        this.joining = team;
        this.$root.request("/lol-lobby/v2/lobby/team/" + team, "POST").then(result => {
            this.joining = "";
            if (result.status >= 200 && result.status < 300) return;
            const reason = result.content && result.content.message ? result.content.message : "error " + result.status;
            this.$root.showNotification("Could not switch teams: " + reason);
        });
    }

    private rows(participants: CustomParticipant[] | undefined): TeamRow[] {
        return (participants || []).map((p, index) => {
            if (p.isBot) {
                const difficulty = p.botDifficulty ? BOT_DIFFICULTY[p.botDifficulty] || "" : "";
                return {
                    key: "bot" + index + "-" + (p.botChampionId || 0),
                    name: "Bot" + (difficulty ? " (" + difficulty + ")" : ""),
                    icon: this.image("/lol-game-data/assets/v1/champion-icons/" + (p.botChampionId || -1) + ".png"),
                    isLeader: false,
                    isMe: false,
                    isBot: true,
                    role: ""
                };
            }

            // Names were loaded for lobby members; custom participants only carry the summoner id.
            const member = this.state.members.filter(m => m.summonerId === p.summonerId)[0];
            const summoner = member && member.summoner;
            const iconId = summoner && typeof summoner.profileIconId === "number" ? summoner.profileIconId : p.summonerIconId;
            return {
                key: "p" + p.summonerId,
                name: summoner && summoner.displayName ? summoner.displayName : (p.summonerName || "Player"),
                icon: this.image(profileIconPath(iconId)),
                isLeader: p.isLeader,
                isMe: p.summonerId === this.state.localMember.summonerId,
                isBot: false,
                role: p.firstPositionPreference || "UNSELECTED"
            };
        });
    }

    private image(path: string): string {
        return this.$root.getAssetImage(path) || OFFLINE_ICON;
    }
}
