import Vue from "vue";
import { Component, Prop } from "vue-property-decorator";
import { default as ChampSelect, ChampSelectState, ChampSelectTimer, ChampSelectAction } from "./champ-select";
import Root from "../root/root";
import { OFFLINE_ICON } from "@/constants";

@Component
export default class Timer extends Vue {
    $root: Root;
    $parent: ChampSelect;

    @Prop()
    state: ChampSelectState;

    now = Date.now();
    intervalId = -1;

    mounted() {
        // Count down from the phase end time rather than subtracting ticks, so the number stays right
        // after the phone was locked or the browser was in the background.
        this.intervalId = <any>setInterval(() => this.now = Date.now(), 250);
    }

    /**
     * Called whenever we are destroyed.
     * This happens when state becomes null, since then the entire
     * champion select component will not render anymore.
     */
    destroyed() {
        if (this.intervalId !== -1) clearInterval(this.intervalId);
    }

    /**
     * @returns the current state as shown on the top of the timer
     */
    get stateSubtitle(): string {
        if (!this.state) return "";

        if (this.state.timer.phase === "PLANNING") return "Declare your champion!";
        if (this.state.timer.phase === "FINALIZATION") return "Choose your loadout!";
        if (this.state.timer.phase === "GAME_STARTING") return "Game is starting!";

        const curTurn = this.$parent.currentTurn;
        if (!curTurn || curTurn.length === 0) return "";

        // Only talk about the ones still busy.
        const stillBusy = curTurn.filter(x => !x.completed);

        // Only a single person is picking.
        if (stillBusy.length === 1) {
            if (stillBusy[0].type === "ten_bans_reveal") return "Bans are revealed!";

            const member = this.$parent.getMember(stillBusy[0].actorCellId);
            return member.displayName + " is " + (stillBusy[0].type === "ban" ? "banning" : "picking");
        }

        // We generalize a bit here by assuming that all actions within a turn are of the same type.
        return stillBusy.length + " people are " + (stillBusy[0].type === "ban" ? "banning" : "picking");
    }

    /**
     * @returns all ban actions in this game, concatenated into a single list
     */
    get allBans(): ChampSelectAction[] {
        return ([] as ChampSelectAction[]).concat(...this.$parent.state!.actions.map(x => x.filter(y => y.type === "ban")));
    }

    /**
     * @returns the bans of our team, with uncompleted bans represented as an id of 0
     */
    get ourBans(): number[] {
        return this.allBans
            .filter(x => this.$parent.getMember(x.actorCellId).isFriendly)
            .map(x => x.completed ? x.championId : 0);
    }

    /**
     * @returns the bans of the enemy team, with uncompleted bans represented as an id of 0
     */
    get enemyBans(): number[] {
        return this.allBans
            .filter(x => !this.$parent.getMember(x.actorCellId).isFriendly)
            .map(x => x.completed ? x.championId : 0);
    }

    /**
     * @returns the path to the icon for the specified champion id
     */
    getChampionIcon(id: number) {
        // The local fallback also covers the no-ban state.
        if (id === -1) return OFFLINE_ICON;

        if (!this.$parent.championDetails[id]) return "";
        return this.$parent.getChampionImage(id) || OFFLINE_ICON;
    }

    /**
     * @returns the whole seconds left in the current phase, or "" when the phase has no time limit
     */
    get secondsLeft(): number | string {
        const timer: ChampSelectTimer | undefined = this.state && this.state.timer;
        if (!timer || timer.isInfinite || typeof timer.endsAt !== "number") return "";
        return Math.max(0, Math.ceil((timer.endsAt - this.now) / 1000));
    }
}
