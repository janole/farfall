import type { FollowState } from "./follow.ts";
import type { HudMode } from "./hud-modes.ts";
import type { Ask } from "./key-table.ts";

// Which keys are worth naming right now: the click that captures the mouse, one key that fits the
// moment (landing, taking off, fighting, following traffic) and the main flying keys for the first seconds. A
// prompt whose key has been used stays away for the rest of the visit. Only the choice is made here,
// without a page; src/prompt-list.ts shows it.

/** Everything that can be prompted for. */
export type PromptId = "click" | "sink" | "takeOff" | "follow" | "alongside" | "fire" | "flares" | "throttle" | "roll";

/** Keys and what they do together. */
export interface PromptPart {
    asks: readonly Ask[];
    says: string;
}

/** What each prompt says, in one or more parts. */
export const promptParts: Record<PromptId, readonly PromptPart[]> = {
    click: [{ asks: ["capture"], says: "Steer with the mouse" }],
    sink: [{ asks: ["sink"], says: "Sink to land" }],
    takeOff: [{ asks: ["throttleUp", "rise"], says: "Take off" }],
    follow: [{ asks: ["follow"], says: "Follow" }],
    alongside: [{ asks: ["formation"], says: "Fly alongside" }],
    fire: [{ asks: ["fire"], says: "Fire" }],
    flares: [{ asks: ["flares"], says: "Flares, missile coming" }],
    throttle: [{ asks: ["throttleUp", "throttleDown"], says: "Throttle" }, { asks: ["zeroThrottle"], says: "Zero" }],
    roll: [{ asks: ["rollLeft", "rollRight"], says: "Roll" }],
};

/** The prompts for the first seconds. */
export const startPrompts: readonly PromptId[] = ["throttle", "roll"];

/** The prompts that fit a moment, of which the first one that applies shows. */
const landing: readonly PromptId[] = ["sink", "takeOff"];
const momentary: readonly PromptId[] = ["flares", ...landing, "fire", "follow", "alongside"];

/** The most prompts at a time. */
const most = 3;
/** Seconds the start's prompts stay once the pilot flies. */
const startSeconds = 9;

/** The ship over the nearest landing pad: how far from its middle in the pad's radii, the height above the ground in metres and the speed along it in m/s. */
export interface Approach {
    away: number;
    height: number;
    drift: number;
}

/** Slow and low over a pad begins within the first limits and ends beyond the second, so it doesn't flicker. Flying over at a fifth of the throttle or more is too fast for it. */
const comes: Approach = { away: 1, height: 120, drift: 15 };
const goes: Approach = { away: 1.5, height: 150, drift: 25 };

/** What the prompts go by, each frame. */
export interface PromptState {
    mode: HudMode;
    /** Whether the mouse is captured. */
    captured: boolean;
    /** Whether a gamepad is in use. */
    onPad: boolean;
    /** Whether the pilot touches the controls. */
    flying: boolean;
    /** What was asked for since the last frame. */
    used: readonly Ask[];
    landed: boolean;
    /** Null with no pad around. */
    approach: Approach | null;
    lock: FollowState;
    /** Whether the weapons work. */
    armed: boolean;
    /** Whether a missile is coming for the ship. */
    threatened: boolean;
    /** Seconds since the last frame. */
    step: number;
}

/** The prompt that fits the moment, among those the HUD's mode allows. */
function fitting({ mode, onPad, landed, lock, armed, threatened }: PromptState, approaching: boolean, done: ReadonlySet<PromptId>): PromptId | undefined
{
    // While the weapons work, the gamepad's buttons for following are theirs.
    const follows = !(armed && onPad);
    const applies: Partial<Record<PromptId, boolean>> = {
        flares: threatened, sink: approaching, takeOff: landed, fire: armed && !landed && lock !== "none",
        follow: follows && lock === "lock", alongside: follows && (lock === "approach" || lock === "follow"),
    };
    const allowed = mode === "full" ? momentary : mode === "minimal" ? ["flares", ...landing] as const : [];
    return allowed.find(id => applies[id] && !done.has(id));
}

/** Makes the choice for one visit: call the result once per frame for the prompts to show, top first. */
export function createPrompts(): (state: PromptState) => readonly PromptId[]
{
    /** Prompts that have done their job. */
    const done = new Set<PromptId>();
    let everCaptured = false;
    let started = false;
    let left = startSeconds;
    let approaching = false;
    let sinking = false;
    let wasLanded = false;
    /** From touching down until the ship has left the pad, so taking off doesn't ask for a landing. */
    let departing = false;

    function followApproach({ landed, approach }: PromptState, sinks: boolean): void
    {
        const { away, height, drift } = approaching || departing ? goes : comes;
        const over = approach !== null && approach.away <= away && approach.height <= height;
        departing = landed || (departing && over);
        approaching = over && !departing && approach.drift <= drift;
        // The key is held all the way down, so its prompt stays until touchdown.
        if (approaching) {sinking ||= sinks;}
        else if (sinking)
        {
            done.add("sink");
            sinking = false;
        }
    }

    /** The start's prompts still to show. */
    function starting({ mode, captured, flying, step }: PromptState, asked: (id: PromptId) => boolean): PromptId[]
    {
        started ||= captured || flying || startPrompts.some(asked);
        if (started) {left -= step;}
        return mode === "full" && left > 0 ? startPrompts.filter(id => !done.has(id)) : [];
    }

    return state =>
    {
        const { mode, captured, onPad, used, landed } = state;
        const asked = (id: PromptId): boolean => promptParts[id].some(({ asks }) => asks.some(ask => used.includes(ask)));

        everCaptured ||= captured;
        for (const id of [...startPrompts, "follow", "alongside", "fire", "flares"] as const) {if (asked(id)) {done.add(id);}}
        // Throttle, rise and sink do other things elsewhere, so they count only where they are
        // prompted for; taking off, the ship is no longer landed once its key has worked.
        if ((landed || wasLanded) && asked("takeOff")) {done.add("takeOff");}
        wasLanded = landed;
        followApproach(state, asked("sink"));

        const click = !captured && !onPad && (mode !== "off" || !everCaptured);
        const moment = fitting(state, approaching, done);
        return [...click ? ["click"] as const : [], ...moment ? [moment] : [], ...starting(state, asked)].slice(0, most);
    };
}
