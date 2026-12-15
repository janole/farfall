import { bankTuning } from "./bank.ts";
import type { FlightInput } from "./flight.ts";
import type { PilotIntent } from "./follow.ts";

// Keyboard, mouse and gamepad onto one set of flight axes. The mouse, with pointer lock, deflects
// a virtual stick that springs back to the centre when the mouse stops, so it commands a turn rate
// like a real stick; the arrow keys stand in for it without a mouse. In the
// plane style, pushing any of them up or forward puts the nose down; otherwise it lifts it. W and S, or the triggers, move a throttle lever that stays where it is left; Shift or a click of the left stick boosts while held. Toggles come
// out as a queue of actions, read once per frame. What the pilot deliberately touched in a frame
// (stick, keys, fresh mouse movement, throttle, slide) is kept apart from the axes, so automatic
// flight can hand back: stick noise, a lever left where it was and a mouse stick springing back
// don't count.

/** A one-shot action from a key or a gamepad button. */
export type Action = "mode" | "drive" | "gravity" | "air" | "view" | "zeroThrottle" | "sun" | "target" | "pitch" | "steering" | "ship" | "lock" | "follow" | "formation" | `jump${1 | 2 | 3 | 4 | 5}` | `planet${1 | 2 | 3}`;

const actionKeys: Partial<Record<string, Action>> = {
    KeyM: "mode",
    KeyZ: "drive",
    KeyG: "gravity",
    KeyB: "air",
    KeyC: "view",
    KeyX: "zeroThrottle",
    KeyT: "sun",
    KeyN: "target",
    KeyP: "pitch",
    KeyV: "steering",
    KeyK: "ship",
    KeyL: "lock",
    KeyJ: "follow",
    KeyU: "formation",
    Digit1: "jump1",
    Digit2: "jump2",
    Digit3: "jump3",
    Digit4: "jump4",
    Digit5: "jump5",
    Digit6: "planet1",
    Digit7: "planet2",
    Digit8: "planet3",
};
const steerKeys = ["KeyW", "KeyS", "KeyQ", "KeyE", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const translateKeys = ["KeyA", "KeyD", "KeyR", "KeyF"];
const boostKeys = ["ShiftLeft", "ShiftRight"];
const flightKeys = new Set([...steerKeys, ...translateKeys, ...boostKeys]);

// Standard-mapping gamepad buttons: A, Y, B, X, LB, RB, LT, RT, Back, right stick click, D-pad up, down, left, right.
const padButtonActions: Partial<Record<number, Action>> = { 0: "mode", 3: "view", 2: "zeroThrottle", 8: "gravity", 1: "air", 11: "drive", 12: "follow", 13: "formation", 14: "lock", 15: "target" };
/** The left stick's click, held to boost. */
const padBoost = 10;
const padLB = 4;
const padRB = 5;
const padLT = 6;
const padRT = 7;
const deadZone = 0.12;
/** A stick or trigger counts as a deliberate takeover beyond this, and the mouse beyond this many pixels in a frame. */
const intentZone = 0.35;
const intentPixels = 4;

/** Throttle lever travel per second while W or S is held. */
const leverRate = 0.6;
/** Stick deflection per pixel of mouse movement, and how fast the stick springs back, in seconds. */
const mouseGain = 0.006;
const mouseReturn = 0.12;

const held = new Set<string>();
const actions: Action[] = [];
const mouseStick = { x: 0, y: 0 };
let mouseMoved = 0;
let lever = 0;
let intent: PilotIntent = { steer: false, translate: false };
let padPressed: boolean[] = [];

function clamp(v: number): number
{
    return Math.max(-1, Math.min(1, v));
}

function key(code: string): number
{
    return Number(held.has(code));
}

function padAxis(v: number | undefined): number
{
    if (v === undefined || Math.abs(v) < deadZone) {return 0;}
    return Math.sign(v) * (Math.abs(v) - deadZone) / (1 - deadZone);
}

function firstPad(): Gamepad | null
{
    return navigator.getGamepads().find(pad => pad?.connected) ?? null;
}

/** Starts listening to the keyboard and mouse; clicking the canvas captures the mouse. */
export function startControls(canvas: HTMLCanvasElement): void
{
    window.addEventListener("keydown", event =>
    {
        const action = actionKeys[event.code];
        if (action && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) {actions.push(action);}
        if (flightKeys.has(event.code)) {held.add(event.code); event.preventDefault();}
    });
    window.addEventListener("keyup", event => held.delete(event.code));
    window.addEventListener("blur", () => { held.clear(); });
    canvas.addEventListener("click", () => { void canvas.requestPointerLock(); });
    document.addEventListener("mousemove", event =>
    {
        if (document.pointerLockElement !== canvas) {return;}
        mouseStick.x = clamp(mouseStick.x + event.movementX * mouseGain);
        mouseStick.y = clamp(mouseStick.y - event.movementY * mouseGain);
        mouseMoved += Math.abs(event.movementX) + Math.abs(event.movementY);
    });
}

/** Whether the mouse is captured for steering. */
export function mouseCaptured(): boolean
{
    return document.pointerLockElement !== null;
}

/** The connected gamepad's name, or null when there is none. */
export function gamepadName(): string | null
{
    return firstPad()?.id ?? null;
}

/** Takes the actions pressed since the last call. */
export function takeActions(): Action[]
{
    return actions.splice(0);
}

/** Sets the throttle lever, from -1 (full reverse) to 1. */
export function setThrottle(value: number): void
{
    lever = clamp(value);
}

/** The throttle lever, from -1 to 1. */
export function throttleLever(): number
{
    return lever;
}

/** Centres the mouse's virtual stick, so an old deflection doesn't steer later. */
export function centreMouse(): void
{
    mouseStick.x = 0;
    mouseStick.y = 0;
}

/** What the pilot deliberately touched in the last read. */
export function pilotIntent(): PilotIntent
{
    return intent;
}

// What the pilot deliberately touched since the last read, past the noise of a resting stick or mouse.
function readIntent(axes: readonly number[], buttons: readonly GamepadButton[]): PilotIntent
{
    const beyond = (v: number | undefined): boolean => Math.abs(v ?? 0) > intentZone;
    const pad = [2, 3].some(i => beyond(axes[i])) || [padLT, padRT].some(i => beyond(buttons[i]?.value)) || [padLB, padRB].some(i => buttons[i]?.pressed === true);
    const moved = mouseMoved > intentPixels;
    mouseMoved = 0;
    return {
        steer: [...steerKeys, ...boostKeys].some(code => held.has(code)) || moved || pad || buttons[padBoost]?.pressed === true,
        translate: translateKeys.some(code => held.has(code)) || beyond(axes[0]) || beyond(axes[1]),
    };
}

/** Reads every device into one flight input; call once per frame with the frame's duration, how much left/right banks the ship, from 0 to 1, and whether up puts the nose down, as in a plane. */
export function readInput(dt: number, banking: number, planePitch: boolean): FlightInput
{
    const pad = firstPad();
    const axes = pad?.axes ?? [];
    const buttons = pad?.buttons ?? [];
    const button = (i: number): number => buttons[i]?.value ?? 0;
    const pressed = buttons.map(b => b.pressed);
    for (const [index, action] of Object.entries(padButtonActions))
    {
        const i = Number(index);
        if (action && pressed[i] && !padPressed[i]) {actions.push(action);}
    }
    padPressed = pressed;

    intent = readIntent(axes, buttons);

    lever = clamp(lever + (key("KeyW") - key("KeyS") + button(padRT) - button(padLT)) * leverRate * dt);
    const stickUp = clamp(mouseStick.y - padAxis(axes[3]) + key("ArrowUp") - key("ArrowDown"));
    const input: FlightInput = {
        pitch: planePitch ? -stickUp : stickUp,
        yaw: clamp(mouseStick.x + padAxis(axes[2]) + key("ArrowRight") - key("ArrowLeft")),
        roll: clamp(key("KeyE") - key("KeyQ") + button(padRB) - button(padLB)),
        strafe: clamp(key("KeyD") - key("KeyA") + padAxis(axes[0])),
        lift: clamp(key("KeyR") - key("KeyF") - padAxis(axes[1])),
        throttle: lever,
        boost: boostKeys.some(code => held.has(code)) || buttons[padBoost]?.pressed === true,
    };
    mouseStick.x *= Math.exp(-dt / (mouseReturn + (bankTuning.mouseReturn - mouseReturn) * banking));
    mouseStick.y *= Math.exp(-dt / mouseReturn);
    return input;
}
