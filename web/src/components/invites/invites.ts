import Vue from "vue";
import Root from "../root/root";
import { Component } from "vue-property-decorator";
import { OFFLINE_ICON } from "@/constants";
import { summonerName, profileIconPath } from "@/util/summoner";

interface Invite {
    invitationId: string;
    canAcceptInvitation: boolean;
    fromSummonerId: number;
    fromSummoner: { displayName: string, profileIconId: number }; // added by us
    queueName: string; // added by us
    mapName: string; // added by us
    gameConfig: { mapId: number, queueId: number };
    state: "Pending" | "Declined";
}

@Component
export default class Invites extends Vue {
    $root: Root;

    invites: Invite[] = [];

    mounted() {
        // Lookups below take a while, so a newer update can finish first. Only the newest one is applied.
        let latest = 0;
        const handleInvitationUpdate = async () => {
            const update = ++latest;
            const result = await this.$root.request("/lol-lobby/v2/received-invitations");
            if (update !== latest) return;

            if (result.status !== 200 || !Array.isArray(result.content)) {
                this.invites = [];
                return;
            }

            // Load and queue summoner info.
            const newInvites: Invite[] = result.content;
            for (const invite of newInvites) {
                const fromSummoner = (await this.$root.request("/lol-summoner/v1/summoners/" + invite.fromSummonerId)).content || {};
                // displayName is empty since Riot IDs; show the Riot ID name instead.
                fromSummoner.displayName = summonerName(fromSummoner, summonerName(invite, "Someone"));
                invite.fromSummoner = fromSummoner;

                const queueInfo = await this.$root.request("/lol-game-queues/v1/queues/" + invite.gameConfig.queueId);
                invite.queueName = (queueInfo.content || {}).description || "";

                const mapInfo = await this.$root.request("/lol-maps/v1/map/" + invite.gameConfig.mapId);
                invite.mapName = (mapInfo.content || {}).name || "";
            }

            // A newer update arrived while this one was loading: drop this one so old invites don't come back.
            if (update !== latest) return;

            this.invites = newInvites;
        };

        // Start observing invitation changes.
        this.$root.observe("/lol-lobby/v2/received-invitations", handleInvitationUpdate);

        // Check for initial pending invites.
        handleInvitationUpdate();
    }

    /**
     * @returns only the pending invites (the ones that can be accepted)
     */
    get pendingInvites(): Invite[] {
        return this.invites.filter(x => x.state === "Pending");
    }

    /**
     * Accepts the specified invite.
     */
    acceptInvite(invite: Invite) {
        this.$root.request("/lol-lobby/v2/received-invitations/" + invite.invitationId + "/accept", "POST");
    }

    /**
     * Declines the specified invite.
     */
    declineInvite(invite: Invite) {
        this.$root.request("/lol-lobby/v2/received-invitations/" + invite.invitationId + "/decline", "POST");
    }

    /**
     * @returns details of the invite, showing the gamemode and map.
     */
    getInviteDetails(invite: Invite): string {
        return (invite.queueName || "Unknown Queue") + " - " + (invite.mapName || "Unknown Map");
    }

    /**
     * @returns the path to the summoner icon for the inviter
     */
    getSummonerIcon(invite: Invite): string {
        const icon = invite.fromSummoner ? profileIconPath(invite.fromSummoner.profileIconId) : "";
        return this.$root.getAssetImage(icon) || OFFLINE_ICON;
    }
}
