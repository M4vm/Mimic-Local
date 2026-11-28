import Vue from "vue";
import Root, { Result } from "../root/root";
import { Component } from "vue-property-decorator";

import AudioPath from "../../static/queue-pop.mp3";

// How long League gives everyone to accept a match.
const READY_CHECK_SECONDS = 12;

interface ReadyCheckState {
    timer: number;
    state: "Invalid" | "InProgress";
    playerResponse: "Accepted" | "Declined";
}

@Component
export default class ReadyCheck extends Vue {
    $root: Root;

    state: ReadyCheckState | null = null;
    audio = new Audio(AudioPath);

    // Countdown to the end of the ready check, measured when each update arrives.
    endsAt = 0;
    now = Date.now();
    private tickId: any = null;

    // Page title flashing while a match waits for an answer, so a background tab shows it too.
    private originalTitle = document.title;
    private titleId: any = null;

    mounted() {
        // Start observing the ready check.
        this.$root.observe("/lol-matchmaking/v1/ready-check", this.handleReadyCheckChange.bind(this));

        // Add a sneaky touch handler on document to make sure we can play a sound when queue pops.
        // iOS only allows you to play sounds "at random" once you've played at least once in response
        // to user interaction. You can play the sound muted and it will still count. Only caveat is that
        // if the user _never_ interacts with the screen until queue pop, the sound will not play. ¯\_(ツ)_/¯
        // Note: This does not seem to apply when the website was added to the home screen.
        // Android Chrome has the same rule, and counts taps (click) rather than touchstart.
        let hasPermission = false;
        const unlock = () => {
            if (hasPermission) return;
            hasPermission = true;
            this.audio.muted = true;
            const played = this.audio.play();
            const reset = () => { this.audio.pause(); this.audio.currentTime = 0; this.audio.muted = false; };
            if (played && played.then) played.then(reset, () => hasPermission = false);
            else reset();
        };
        document.body.addEventListener("touchstart", unlock);
        document.body.addEventListener("click", unlock);
    }

    destroyed() {
        this.stopAlert();
    }

    /**
     * Handles a change to the ready check state. Plays sounds(/vibrates) if needed.
     * Note: this cannot be an arrow function for various changes. See the lobby component for more info.
     */
    handleReadyCheckChange = async function(this: ReadyCheck, result: Result) {
        if (result.status !== 200) {
            this.state = null;
            return;
        }

        const newState: ReadyCheckState = result.content;
        const wasInProgress = !!this.state && this.state.state === "InProgress";

        // The client answers 404 while not in queue, so the previous state is often null rather than
        // "Invalid". Alert whenever a ready check starts, whatever came before.
        if (!wasInProgress && newState.state === "InProgress") this.startAlert();

        if (newState.state === "InProgress") {
            const elapsed = typeof newState.timer === "number" ? newState.timer : 0;
            this.endsAt = Date.now() + Math.max(0, READY_CHECK_SECONDS - elapsed) * 1000;
        }

        // Stop buzzing once answered (here or on the PC) or once the check is over.
        if (newState.state !== "InProgress" || newState.playerResponse === "Accepted" || newState.playerResponse === "Declined") {
            this.stopAlert();
        }

        this.state = newState;
    };

    /** Plays the queue pop sound, vibrates and flashes the page title. */
    private startAlert() {
        this.audio.muted = false;
        this.audio.currentTime = 0;
        const played = this.audio.play();
        if (played && played.catch) played.catch(() => { /* the browser has not allowed sound yet */ });

        // Buzz in bursts for most of the ready check, on devices that support it.
        const vibrate = navigator.vibrate || (<any>navigator).webkitVibrate || (<any>navigator).mozVibrate;
        if (vibrate) {
            const pattern: number[] = [];
            for (let i = 0; i < 8; i++) pattern.push(500, 250);
            vibrate.call(navigator, pattern);
        }

        this.now = Date.now();
        if (!this.tickId) this.tickId = setInterval(() => this.now = Date.now(), 250);

        if (!this.titleId) {
            this.originalTitle = document.title;
            let on = false;
            this.titleId = setInterval(() => {
                on = !on;
                document.title = on ? "Match found!" : this.originalTitle;
            }, 800);
        }
    }

    /** Stops vibrating, the countdown and the title flashing. */
    private stopAlert() {
        const vibrate = navigator.vibrate || (<any>navigator).webkitVibrate;
        if (vibrate) vibrate.call(navigator, 0);
        if (this.tickId) clearInterval(this.tickId);
        if (this.titleId) clearInterval(this.titleId);
        this.tickId = this.titleId = null;
        document.title = this.originalTitle;
    }

    /** @returns the whole seconds left to answer the ready check */
    get secondsLeft(): number {
        return Math.max(0, Math.ceil((this.endsAt - this.now) / 1000));
    }

    /**
     * @returns if the ready check popup should show
     */
    get shouldShow(): boolean {
        return !!(this.state && this.state.state === "InProgress");
    }

    /**
     * Computes the width of the countdown progress bar and returns it as a css property.
     */
    get progressWidth() {
        if (!this.state) return "width: 0%;";
        return "width: " + (this.secondsLeft * (100 / READY_CHECK_SECONDS)) + "%;";
    }

    /**
     * Checks whether or not the user has already responded to the current ready check.
     */
    get hasResponded() {
        return this.state && (this.state.playerResponse === "Accepted" || this.state.playerResponse === "Declined");
    }

    /**
     * Accepts the ready check.
     */
    accept() {
        this.stopAlert();
        this.$root.request("/lol-matchmaking/v1/ready-check/accept", "POST");
    }

    /**
     * Declines the ready check.
     */
    decline() {
        this.stopAlert();
        this.$root.request("/lol-matchmaking/v1/ready-check/decline", "POST");
    }
}