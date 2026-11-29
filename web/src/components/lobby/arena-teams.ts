import Vue from "vue";
import Root from "../root/root";
import { Component, Prop } from "vue-property-decorator";
import { LobbyMember, LobbyState } from "./lobby";
import { OFFLINE_ICON } from "@/constants";
import { profileIconPath } from "@/util/summoner";

/** Arena's game mode name in the client. */
export const ARENA_GAME_MODE = "CHERRY";

// Teams and seats per team for each Arena queue, copied from the League client's own lobby
// (QUEUE_ID_TO_MULTITEAM_LOBBY_CONFIG). Queue 1750, Arena 3x6, is six teams of three.
const ARENA_LAYOUTS: { [queueId: number]: { teams: number, seats: number } } = {
    1700: { teams: 8, seats: 2 }, 1704: { teams: 2, seats: 2 }, 1710: { teams: 8, seats: 2 },
    1720: { teams: 8, seats: 2 }, 1740: { teams: 6, seats: 3 }, 1741: { teams: 5, seats: 2 },
    1742: { teams: 6, seats: 2 }, 1744: { teams: 7, seats: 2 }, 1750: { teams: 6, seats: 3 },
    1756: { teams: 2, seats: 3 }, 1759: { teams: 3, seats: 3 }, 1762: { teams: 4, seats: 3 },
    1765: { teams: 5, seats: 3 }, 1767: { teams: 8, seats: 2 }
};

interface Seat {
    team: number;     // subteamIndex, from 1
    position: number; // intraSubteamPosition, from 1
    member: LobbyMember | null;
}

/**
 * The teams of an Arena lobby. Each team has a few seats; tap an empty seat, or a team's Join
 * button, to move there. Team and seat numbers start at 1, as in the League client.
 */
@Component
export default class ArenaTeams extends Vue {
    $root: Root;

    @Prop()
    state: LobbyState;

    // "team,position" of the seat being taken, while the request is on its way.
    moving = "";

    get layout(): { teams: number, seats: number } {
        const known = ARENA_LAYOUTS[this.state.gameConfig.queueId];
        if (known) return known;

        // Unknown Arena queue: fit the teams players are already on, at least eight teams of two.
        const seats = Math.max(2, ...this.state.members.map(m => m.intraSubteamPosition || 0));
        const teams = Math.max(Math.ceil((this.state.gameConfig.maxLobbySize || 16) / seats), ...this.state.members.map(m => m.subteamIndex || 0));
        return { teams, seats };
    }

    /** @returns every team with its seats, filled with the members sitting there */
    get teams(): Seat[][] {
        const result: Seat[][] = [];
        for (let team = 1; team <= this.layout.teams; team++) {
            const seats: Seat[] = [];
            for (let position = 1; position <= this.layout.seats; position++) {
                const member = this.state.members.filter(m => m.subteamIndex === team && m.intraSubteamPosition === position)[0] || null;
                seats.push({ team, position, member });
            }
            result.push(seats);
        }
        return result;
    }

    /** @returns members not on any team yet */
    get unassigned(): LobbyMember[] {
        return this.state.members.filter(m => !m.subteamIndex || !m.intraSubteamPosition
            || m.subteamIndex > this.layout.teams || m.intraSubteamPosition > this.layout.seats);
    }

    get myTeam(): number {
        return this.state.localMember.subteamIndex || 0;
    }

    /** @returns how many seats on the team are taken */
    filled(seats: Seat[]): number {
        return seats.filter(s => s.member).length;
    }

    isFull(seats: Seat[]): boolean {
        return seats.every(s => !!s.member);
    }

    /** @returns whether the local player can move to the team */
    canJoin(seats: Seat[]): boolean {
        return !this.moving && seats[0].team !== this.myTeam && seats.some(s => !s.member);
    }

    /** Takes the first empty seat on the team. */
    joinTeam(seats: Seat[]) {
        if (!this.canJoin(seats)) return;
        const seat = seats.filter(s => !s.member)[0];
        this.takeSeat(seat);
    }

    /** Moves the local player to an empty seat, also within their own team. */
    takeSeat(seat: Seat) {
        if (seat.member || this.moving) return;
        this.moving = seat.team + "," + seat.position;
        this.$root.request("/lol-lobby/v2/lobby/subteamData", "PUT", JSON.stringify({
            subteamIndex: seat.team,
            intraSubteamPosition: seat.position
        })).then(result => {
            this.moving = "";
            if (result.status >= 200 && result.status < 300) return;
            const reason = result.content && result.content.message ? result.content.message : "error " + result.status;
            this.$root.showNotification("Could not switch teams: " + reason);
        });
    }

    isMoving(seat: Seat): boolean {
        return this.moving === seat.team + "," + seat.position;
    }

    isMe(member: LobbyMember | null): boolean {
        return !!member && member.summonerId === this.state.localMember.summonerId;
    }

    memberName(member: LobbyMember): string {
        return member.summoner && member.summoner.displayName ? member.summoner.displayName : (member.summonerName || "Player");
    }

    memberIcon(member: LobbyMember): string {
        const summoner = member.summoner;
        const iconId = summoner && typeof summoner.profileIconId === "number" ? summoner.profileIconId : member.summonerIconId;
        return this.$root.getAssetImage(profileIconPath(iconId)) || OFFLINE_ICON;
    }
}
