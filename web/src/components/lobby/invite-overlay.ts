import Vue from "vue";
import Root from "../root/root";
import { Component, Prop } from "vue-property-decorator";
import { InvitationMetadata, LobbyState } from "./lobby";
import { OFFLINE_ICON } from "@/constants";
import { summonerName, profileIconPath } from "@/util/summoner";

/** A friend from the League chat list. */
interface ChatFriend {
    summonerId: number;
    gameName: string;
    name: string;
    icon: number;
    availability: string; // chat, away, dnd, mobile, offline
    product: string;      // e.g. league_of_legends
}

/** A player suggested by the client (recent teammates, friends of friends). */
interface SuggestedPlayer {
    summonerId: number;
    summonerName?: string;
    gameName?: string;
}

/** One invitable row in the overlay. */
interface InviteRow {
    summonerId: number;
    name: string;
    iconId: number | null;
    status: string;
}

const AVAILABILITY_ORDER: { [availability: string]: number } = { chat: 0, away: 1, dnd: 2 };
const AVAILABILITY_LABEL: { [availability: string]: string } = { chat: "Online", away: "Away", dnd: "Busy" };

/**
 * Overlay for inviting players to the lobby: online friends, the client's suggestions,
 * and a Riot ID search.
 */
@Component
export default class InviteOverlay extends Vue {
    $root: Root;

    @Prop()
    show: boolean;

    @Prop()
    state: LobbyState;

    inviteName: string = "";
    friends: ChatFriend[] = [];
    suggestions: SuggestedPlayer[] = [];

    // Summoner details for suggestions, which only carry an id since Riot IDs replaced summoner names.
    suggestionDetails: { [summonerId: number]: { name: string, iconId: number | null } } = {};

    mounted() {
        this.$root.observe("/lol-chat/v1/friends", result => {
            this.friends = result.status === 200 && Array.isArray(result.content) ? result.content : [];
        });

        this.$root.observe("/lol-suggested-players/v1/suggested-players", result => {
            this.suggestions = result.status === 200 && Array.isArray(result.content) ? result.content : [];
            this.loadSuggestionDetails();
        });

        (<any>this.$refs.inviteField).addEventListener("focus", () => {
            document.body.classList.add("in-input");
        });

        (<any>this.$refs.inviteField).addEventListener("blur", () => {
            document.body.classList.remove("in-input");
        });
    }

    destroyed() {
        this.$root.unobserve("/lol-chat/v1/friends");
        this.$root.unobserve("/lol-suggested-players/v1/suggested-players");
    }

    /** Summoner ids already in the lobby or already invited, which are not offered again. */
    private get excludedIds(): number[] {
        if (!this.state) return [];
        return this.state.members.map(x => x.summonerId)
            .concat(this.state.invitations.filter(x => x.state === "Pending" || x.state === "Accepted").map(x => x.toSummonerId));
    }

    /** Friends who are online in League and can be invited, most available first. */
    get onlineFriends(): InviteRow[] {
        const excluded = this.excludedIds;
        return this.friends
            .filter(x => x.summonerId && x.product === "league_of_legends" && AVAILABILITY_ORDER[x.availability] !== undefined
                && excluded.indexOf(x.summonerId) === -1)
            .sort((a, b) => AVAILABILITY_ORDER[a.availability] - AVAILABILITY_ORDER[b.availability]
                || (a.gameName || a.name || "").localeCompare(b.gameName || b.name || ""))
            .map(x => ({
                summonerId: x.summonerId,
                name: x.gameName || x.name || "Friend",
                iconId: typeof x.icon === "number" && x.icon >= 0 ? x.icon : null,
                status: AVAILABILITY_LABEL[x.availability]
            }));
    }

    /** Suggested players that are not already listed as friends, in the lobby or invited. */
    get suggestedRows(): InviteRow[] {
        const excluded = this.excludedIds.concat(this.onlineFriends.map(x => x.summonerId));
        return this.suggestions
            .filter(x => x.summonerId && excluded.indexOf(x.summonerId) === -1)
            .map(x => {
                const details = this.suggestionDetails[x.summonerId];
                return {
                    summonerId: x.summonerId,
                    name: details ? details.name : summonerName(x, "Loading…"),
                    iconId: details ? details.iconId : null,
                    status: ""
                };
            });
    }

    /** Looks up names and profile icons for suggestions we have not resolved yet. */
    private async loadSuggestionDetails() {
        for (const suggestion of this.suggestions) {
            const id = suggestion.summonerId;
            if (!id || this.suggestionDetails[id]) continue;
            const result = await this.$root.request("/lol-summoner/v1/summoners/" + id);
            const summoner = result.status === 200 ? result.content : null;
            Vue.set(this.suggestionDetails, id, {
                name: summonerName(summoner, summonerName(suggestion, "Unknown player")),
                iconId: summoner && typeof summoner.profileIconId === "number" ? summoner.profileIconId : null
            });
        }
    }

    /** @returns the profile picture for a row, or the placeholder while it loads. */
    profileIcon(iconId: number | null | undefined): string {
        return this.$root.getAssetImage(profileIconPath(iconId)) || OFFLINE_ICON;
    }

    /**
     * Invites the summoner with the specified id.
     */
    invite(toSummonerId: number) {
        this.$root.request("/lol-lobby/v2/lobby/invitations", "POST", JSON.stringify([{ toSummonerId }]));
    }

    /**
     * Looks up the Riot ID the user entered (Name#TAG) and invites that player if they exist.
     */
    inviteManually() {
        const riotId = this.inviteName.trim();
        if (!riotId) return;
        if (riotId.indexOf("#") === -1) {
            alert("Enter the full Riot ID, including the tag, like Name#EUW.");
            return;
        }

        this.$root.request("/lol-summoner/v1/summoners?name=" + encodeURIComponent(riotId)).then(result => {
            if (result.status !== 200 || !result.content || !result.content.summonerId) {
                alert("No player named " + riotId + " was found. Check the name and tag.");
                return;
            }

            this.invite(result.content.summonerId);
            this.inviteName = ""; // clear field
        });
    }

    /**
     * Returns an icon name that shows the state of the specified invite.
     */
    getInvitationIcon(invite: InvitationMetadata): string {
        if (invite.state === "Declined") return "ion-close";
        if (invite.state === "Accepted") return "ion-checkmark";
        if (invite.state === "Kicked") return "ion-close"; // maybe find a better icon for this?
        return "ion-ios-more";
    }
}
