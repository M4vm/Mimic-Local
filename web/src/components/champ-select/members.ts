import Root from "../root/root";
import Vue from "vue";
import { Component, Prop } from "vue-property-decorator";
import { default as ChampSelect, ChampSelectState, ChampSelectMember, ChampSelectAction, SwapContract } from "./champ-select";
import { POSITION_NAMES, OFFLINE_ICON, Role, roleImage } from "@/constants";

// Arena team names, in seat order, as the League client shows them in champion select.
const ARENA_TEAM_NAMES = ["Poro", "Minion", "Scuttle", "Krug", "Raptor", "Sentinel", "Wolf", "Gromp"];

@Component
export default class Members extends Vue {
    $root: Root;
    $parent: ChampSelect;

    @Prop()
    state: ChampSelectState;

    // The teammate whose swap menu is open, or -1.
    swapMenuCell = -1;

    /**
     * @returns the teams to show. Arena puts every player in one list, so it is split into the
     * client's small teams (seats 0-2, 3-5, ... in Arena 3x6; pairs in duo Arena), with the local
     * player's team first and the others named like in the League client.
     */
    get teamSections(): { key: string, name: string, members: ChampSelectMember[] }[] {
        if (!this.$parent.isArena) return [{ key: "mine", name: "Your Team", members: this.state.myTeam }];

        const size = this.$parent.arenaTeamSize;
        const teams: { [index: number]: ChampSelectMember[] } = {};
        this.state.myTeam.forEach(member => {
            const index = Math.floor(member.cellId / size);
            (teams[index] = teams[index] || []).push(member);
        });

        const mine = Math.floor(this.state.localPlayer.cellId / size);
        return Object.keys(teams).map(Number)
            .sort((a, b) => (a === mine ? -1 : b === mine ? 1 : a - b))
            .map(index => ({
                key: "team" + index,
                name: index === mine ? "Your Team" : (ARENA_TEAM_NAMES[index] || "Team " + (index + 1)),
                members: teams[index].sort((a, b) => a.cellId - b.cellId)
            }));
    }

    /** @returns the role swap with the teammate in the cell, if the client offers one */
    positionSwap(cellId: number): SwapContract | undefined {
        return (this.state.positionSwaps || []).filter(x => x.cellId === cellId)[0];
    }

    /** @returns the pick order swap with the teammate in the cell, if the client offers one */
    pickOrderSwap(cellId: number): SwapContract | undefined {
        return (this.state.pickOrderSwaps || []).filter(x => x.cellId === cellId)[0];
    }

    /** @returns whether a swap with the teammate can be requested or is in progress */
    canSwapWith(member: ChampSelectMember): boolean {
        if (member === this.state.localPlayer || member.playerType === "BOT") return false;
        const usable = (swap?: SwapContract) => !!swap && (swap.state === "AVAILABLE" || swap.state === "SENT");
        return usable(this.positionSwap(member.cellId)) || usable(this.pickOrderSwap(member.cellId));
    }

    /** @returns whether we asked the teammate for a swap and are waiting for an answer */
    hasSentSwap(member: ChampSelectMember): boolean {
        const sent = (swap?: SwapContract) => !!swap && swap.state === "SENT";
        return sent(this.positionSwap(member.cellId)) || sent(this.pickOrderSwap(member.cellId));
    }

    toggleSwapMenu(member: ChampSelectMember) {
        this.swapMenuCell = this.swapMenuCell === member.cellId ? -1 : member.cellId;
    }

    /** @returns the role name for the member, or "" in blind pick */
    roleName(member: ChampSelectMember | undefined): string {
        if (!member || !member.assignedPosition) return "";
        return POSITION_NAMES[member.assignedPosition.toUpperCase()] || "";
    }

    /** @returns when the member picks, like "2nd", from the order of the pick actions */
    pickOrder(member: ChampSelectMember | undefined): string {
        if (!member) return "";
        const picks = (<ChampSelectAction[]>[]).concat(...this.state.actions).filter(x => x.type === "pick");
        const order: number[] = [];
        picks.forEach(x => order.indexOf(x.actorCellId) === -1 && this.memberIsFriendly(x.actorCellId) && order.push(x.actorCellId));
        const index = order.indexOf(member.cellId);
        if (index === -1) return "";
        const n = index + 1;
        return n + (n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th");
    }

    private memberIsFriendly(cellId: number): boolean {
        return this.state.myTeam.some(x => x.cellId === cellId);
    }

    /** @returns e.g. "You: Mid → Top" for a role swap with the member */
    roleSwapDetail(member: ChampSelectMember): string {
        const mine = this.roleName(this.state.localPlayer), theirs = this.roleName(member);
        return mine && theirs ? "You: " + mine + " → " + theirs : "";
    }

    /** @returns e.g. "You: 2nd → 4th" for a pick order swap with the member */
    pickSwapDetail(member: ChampSelectMember): string {
        const mine = this.pickOrder(this.state.localPlayer), theirs = this.pickOrder(member);
        return mine && theirs ? "You: " + mine + " → " + theirs : "";
    }

    /** Requests a swap, or cancels the request if one is already waiting. */
    toggleSwap(kind: "position-swaps" | "pick-order-swaps", swap: SwapContract | undefined) {
        if (!swap) return;
        if (swap.state === "AVAILABLE") this.sendSwap(kind, swap, "request", "Could not request the swap");
        else if (swap.state === "SENT") this.sendSwap(kind, swap, "cancel", "Could not cancel the swap");
        this.swapMenuCell = -1;
    }

    /** Swap requests from teammates waiting for our answer. */
    get incomingSwaps(): { kind: "position-swaps" | "pick-order-swaps", swap: SwapContract, text: string }[] {
        if (!this.state) return [];
        const nameOf = (cellId: number) => {
            const member = this.state.myTeam.filter(x => x.cellId === cellId)[0];
            return { member, name: member ? member.displayName : "A teammate" };
        };

        const role = (this.state.positionSwaps || []).filter(x => x.state === "RECEIVED").map(swap => {
            const { member, name } = nameOf(swap.cellId);
            const detail = member ? this.roleSwapDetail(member) : "";
            return { kind: <"position-swaps">"position-swaps", swap, text: name + " wants to swap roles" + (detail ? " (" + detail + ")" : "") };
        });
        const pick = (this.state.pickOrderSwaps || []).filter(x => x.state === "RECEIVED").map(swap => {
            const { member, name } = nameOf(swap.cellId);
            const detail = member ? this.pickSwapDetail(member) : "";
            return { kind: <"pick-order-swaps">"pick-order-swaps", swap, text: name + " wants to swap pick order" + (detail ? " (" + detail + ")" : "") };
        });
        return role.concat(<any>pick);
    }

    answerSwap(kind: "position-swaps" | "pick-order-swaps", swap: SwapContract, accept: boolean) {
        this.sendSwap(kind, swap, accept ? "accept" : "decline", accept ? "Could not accept the swap" : "Could not decline the swap");
    }

    private sendSwap(kind: string, swap: SwapContract, verb: string, failure: string) {
        this.$root.request("/lol-champ-select/v1/session/" + kind + "/" + swap.id + "/" + verb, "POST").then(result => {
            if (result.status >= 200 && result.status < 300) return;
            const reason = result.content && typeof result.content.message === "string" ? result.content.message : "error " + result.status;
            this.$root.showNotification(failure + ": " + reason);
        });
    }

    /**
     * @returns the background champion splash image for the specified member.
     */
    getBackgroundStyle(member: ChampSelectMember): string {
        const act = this.$parent.getActions(member);
        const champId = (act ? act.championId : 0) || member.championId || member.championPickIntent;
        if (!champId) return "background-color: transparent;";

        const champ = this.$parent.championDetails[champId];
        if (!champ) return "background-color: transparent;";

        const fade = champId === member.championPickIntent ? "opacity: 0.6;" : "";

        // Once everyone has picked, show the chosen skin where we know it (only our own skin inventory is loaded).
        if (this.$parent.hasEveryonePicked && member.selectedSkinId) {
            const skin = this.$parent.skins.filter(x => x.id === member.selectedSkinId)[0];
            const tile = skin && skin.tilePath ? this.$parent.getAssetImage(skin.tilePath) : "";
            if (tile) return this.$parent.assetBackground(tile, fade);
        }

        return this.$parent.assetBackground(this.$parent.getChampionImage(champId), fade);
    }

    /**
     * @returns the active overlay animation class for the specified member.
     */
    getActiveOverlayClass(member: ChampSelectMember): string {
        if (!this.state) return "";
        if (this.state.timer.phase !== "BAN_PICK") return "";
        const act = this.$parent.getActions(member);
        if (!act || act.completed) return "";
        return act.type === "ban" ? "banning" : "picking";
    }

    /** @returns the role icon for the member, or "" in blind pick and for hidden enemy roles */
    roleIcon(member: ChampSelectMember): string {
        if (!member.assignedPosition) return "";
        const role = <Role>member.assignedPosition.toUpperCase();
        return POSITION_NAMES[role] ? roleImage(role) : "";
    }

    /** @returns the role name for the member's icon tooltip */
    roleTitle(member: ChampSelectMember): string {
        return member.assignedPosition ? POSITION_NAMES[member.assignedPosition.toUpperCase()] || "" : "";
    }

    /** @returns the name of the champion the member picked or is hovering, or "" */
    championName(member: ChampSelectMember): string {
        const act = this.$parent.getActions(member);
        const champId = (act && act.type !== "ban" ? act.championId : 0) || member.championId || member.championPickIntent;
        const champ = champId ? this.$parent.championDetails[champId] : null;
        return champ ? champ.name : "";
    }

    /**
     * @returns the subtext for the specified member: the champion they picked or are hovering,
     * followed by what they are doing right now. Their role is shown as an icon instead.
     */
    getMemberSubtext(member: ChampSelectMember): string {
        if (!this.state) return "";
        let extra = this.state.timer.phase === "PLANNING" && member === this.state.localPlayer ? "Declaring Intent" : "";

        const cur = this.$parent.getActions(member);
        if (cur && !cur.completed && !extra) {
            extra = cur.type === "ban" ? "Banning..." : "Picking...";
        }

        const next = this.$parent.getActions(member, true);
        if (next && !extra) {
            extra = next.type === "ban" ? "Banning Next..." : "Picking Next...";
        }

        const champion = this.championName(member);
        return champion && extra ? champion + " - " + extra : champion || extra;
    }

    /**
     * @returns the url to the icon for the specified summoner icon id
     */
    getSummonerSpellImage(id: number): string {
        if (!this.$parent.summonerSpellDetails[id]) return "";

        return this.$parent.getAssetImage(this.$parent.summonerSpellDetails[id].iconPath || "") || OFFLINE_ICON;
    }
}
