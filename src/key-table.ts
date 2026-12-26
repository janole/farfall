import type { Action, Held } from "./controls.ts";
import { features } from "./features.ts";

// Every key and gamepad button in one table: src/controls.ts takes its actions from here, the menu
// lists it and the key prompts take their caps from it, so they can't drift apart. Keys are `KeyboardEvent.code`s and gamepad buttons
// are indexes in the standard mapping; anything else is written out as it should read.

/** What a prompt can name the key for: an action, something held down, or the click that captures the mouse. */
export type Ask = Action | Held | "capture";

/** One line of the table: something the pilot can do and what does it. */
export interface Control {
    does: string;
    keys: readonly string[];
    pad?: readonly (number | string)[];
    /** What each key asks for, in the keys' order, and each gamepad button in theirs; left out for what is held or belongs to the HUD or the menu. */
    actions?: readonly Action[];
    /** Whether the gamepad's buttons do this only while the weapons are at hand, in the combat drive, instead of what they do otherwise. */
    armed?: boolean;
    /** The same for what is held, where a prompt names it; a stick has one entry for both its ways. */
    holds?: readonly (Held | "capture")[];
}

/** Controls that belong together. */
export interface ControlGroup {
    title: string;
    controls: readonly Control[];
}

/** The gamepad button that opens and closes the menu. */
export const padStart = 9;

const weapons: ControlGroup = {
    title: "Weapons, in the combat drive",
    controls: [
        { does: "Fire, hold", keys: ["Space", "Left button"], pad: [1], holds: ["fire"], armed: true },
        { does: "Laser / cannon", keys: ["Comma", "Wheel"], pad: [12], actions: ["gun"], armed: true },
        { does: "Missile at the lock", keys: ["KeyY", "Right button"], pad: [8], actions: ["missile"], armed: true },
        { does: "Flares against missiles", keys: ["KeyO", "Middle button"], pad: [13], actions: ["flares"], armed: true },
        { does: "Practice drone out / back", keys: ["Digit0"], actions: ["drone"] },
    ],
};

const onFoot: ControlGroup = {
    title: "On foot",
    controls: [
        { does: "Get out of the landed ship / back in", keys: ["KeyE"], actions: ["door"] },
        { does: "Look around", keys: ["Mouse"] },
        { does: "Walk", keys: ["KeyW", "KeyA", "KeyS", "KeyD"] },
        { does: "Run, hold", keys: ["Shift"] },
    ],
};

/** Every control, in the order the menu lists them. */
export const controlGroups: readonly ControlGroup[] = [
    {
        title: "Flying",
        controls: [
            { does: "Steer with the mouse", keys: ["Click"], holds: ["capture"] },
            { does: "Pitch and turn", keys: ["Mouse", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"], pad: ["Right stick"] },
            { does: "Roll left / right", keys: ["KeyQ", "KeyE"], pad: [4, 5], holds: ["rollLeft", "rollRight"] },
            { does: "Throttle up / down", keys: ["KeyW", "KeyS"], pad: [7, 6], holds: ["throttleUp", "throttleDown"] },
            { does: "Throttle to zero", keys: ["KeyX"], pad: [2], actions: ["zeroThrottle"] },
            { does: "Slide left / right", keys: ["KeyA", "KeyD"], pad: ["Left stick ↔"] },
            { does: "Rise / sink", keys: ["KeyR", "KeyF"], pad: ["Left stick ↕"], holds: ["rise", "sink"] },
            { does: "Flight assist on / off", keys: ["KeyM"], pad: [0], actions: ["mode"] },
            { does: "Cruise / combat drive", keys: ["KeyZ"], pad: [11], actions: ["drive"] },
            { does: "Boost in the combat drive, hold", keys: ["Shift"], pad: [10] },
            { does: "Pitch: plane / direct", keys: ["KeyP"], actions: ["pitch"] },
            { does: "Steering: plane / classic", keys: ["KeyV"], actions: ["steering"] },
        ],
    },
    ...features.combat ? [weapons] : [],
    {
        title: "Traffic and targets",
        controls: [
            { does: "Lock traffic, next, clear", keys: ["KeyL"], pad: [14], actions: ["lock"] },
            { does: "Follow the lock / hand back", keys: ["KeyJ"], pad: [12], actions: ["follow"] },
            { does: "Trail behind / fly alongside", keys: ["KeyU"], pad: [13], actions: ["formation"] },
            { does: "Next target planet", keys: ["KeyN"], pad: [15], actions: ["target"] },
        ],
    },
    {
        title: "View",
        controls: [
            { does: "Menu and pause", keys: ["Escape"], pad: [padStart] },
            { does: "Chase / cockpit view", keys: ["KeyC"], pad: [3], actions: ["view"] },
            { does: "HUD: full, minimal, off", keys: ["KeyH"] },
            { does: "Debug numbers", keys: ["KeyI"] },
        ],
    },
    {
        title: "Trying things out",
        controls: [
            { does: "Gravity on / off", keys: ["KeyG"], pad: [8], actions: ["gravity"] },
            { does: "Air on / off", keys: ["KeyB"], pad: [1], actions: ["air"] },
            { does: "Move the sun on", keys: ["KeyT"], actions: ["sun"] },
            { does: "Next ship design", keys: ["KeyK"], actions: ["ship"] },
            { does: "Jump to 50 m … 2,000 km up", keys: ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5"], actions: ["jump1", "jump2", "jump3", "jump4", "jump5"] },
            { does: "Jump to Home, moon, desert", keys: ["Digit6", "Digit7", "Digit8"], actions: ["planet1", "planet2", "planet3"] },
            { does: "Jump to the target planet", keys: ["Digit9"], actions: ["jumpTarget"] },
        ],
    },
    ...features.onFoot ? [onFoot] : [],
];

const keyNames: Partial<Record<string, string>> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Escape: "Esc", Comma: "," };
const padNames = ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "Back", "Start", "Left stick click", "Right stick click", "D-pad ↑", "D-pad ↓", "D-pad ←", "D-pad →"];

/** What is printed on a key, or the text itself for anything that is no key code. */
export function keyName(code: string): string
{
    return keyNames[code] ?? code.replace(/^(Key|Digit)(?=.$)/, "");
}

/** What a gamepad button is called, or the text itself for a stick. */
export function padName(button: number | string): string
{
    return typeof button === "string" ? button : padNames[button] ?? String(button);
}

const controls = controlGroups.flatMap(group => group.controls);

/** What is printed on the key, or with `onPad` on the gamepad's button, that asks for something; a gamepad without a button for it leaves it to the key. */
export function capOf(ask: Ask, onPad: boolean): string
{
    for (const { keys, pad, actions, holds } of controls)
    {
        const i = (actions ?? holds ?? []).findIndex(each => each === ask);
        if (i < 0) {continue;}
        if (!onPad || !pad) {return keyName(keys[i] ?? "");}
        return padName(pad[i] ?? pad[0] ?? "").replace("↕", i === 0 ? "↑" : "↓");
    }
    throw new Error(`No key asks for ${ask}.`);
}

/** The action of each key that has one. */
export const actionKeys: ReadonlyMap<string, Action> = new Map(controls.flatMap(({ keys, actions = [] }) =>
    keys.flatMap((code, i) => actions[i] ? [[code, actions[i]] as const] : [])));

function padMap(listed: readonly Control[]): Map<number, Action>
{
    return new Map(listed.flatMap(({ pad = [], actions = [] }) =>
        pad.flatMap((button, i) => typeof button === "number" && actions[i] ? [[button, actions[i]] as const] : [])));
}

const armedControls = controls.filter(({ armed }) => armed);
/** The buttons the weapons take over, whether they act once or are held. */
const taken = new Set(armedControls.flatMap(({ pad = [] }) => pad));

/** The action of each gamepad button that has one. */
export const padActions: ReadonlyMap<number, Action> = padMap(controls.filter(({ armed }) => !armed));

/** The same while the weapons are at hand. */
export const armedPadActions: ReadonlyMap<number, Action> = new Map([...[...padActions].filter(([button]) => !taken.has(button)), ...padMap(armedControls)]);
