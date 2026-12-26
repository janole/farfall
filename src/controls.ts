import { bankTuning } from "./bank.ts";
import type { FlightInput } from "./flight.ts";
import type { PilotIntent } from "./follow.ts";
import { actionKeys, armedPadActions, padActions } from "./key-table.ts";
import { capture } from "./stillpine/pointer-lock.ts";
import type { WalkInput } from "./stillpine/walker.ts";

// Keyboard, mouse and gamepad onto one set of flight axes. The mouse, with pointer lock, deflects
// a virtual stick that springs back to the centre when the mouse stops, so it commands a turn rate
// like a real stick; the arrow keys stand in for it without a mouse. In the
// plane style, pushing any of them up or forward puts the nose down; otherwise it lifts it. W and S, or the triggers, move a throttle lever that stays where it is left; Shift or a click of the left stick boosts while held. The space bar or the captured mouse's button fires. Toggles come
// out as a queue of actions, read once per frame; src/key-table.ts says which key asks for which.
// What the pilot deliberately touched in a frame
// (stick, keys, fresh mouse movement, throttle, slide) is kept apart from the axes, so automatic
// flight can hand back: stick noise, a lever left where it was and a mouse stick springing back
// don't count.

/** A one-shot action from a key or a gamepad button. */
export type Action = "mode" | "drive" | "gravity" | "air" | "view" | "zeroThrottle" | "sun" | "target" | "pitch" | "steering" | "ship" | "lock" | "follow" | "formation" | `jump${1 | 2 | 3 | 4 | 5}` | `planet${1 | 2 | 3}` | "jumpTarget" | "door" | "gun" | "missile" | "flares" | "drone";

/** What the pilot holds down to fly, by keys or gamepad, as far as the key prompts name it. */
export type Held = "throttleUp" | "throttleDown" | "rollLeft" | "rollRight" | "rise" | "sink" | "fire";

const steerKeys = ["KeyW", "KeyS", "KeyQ", "KeyE", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const translateKeys = ["KeyA", "KeyD", "KeyR", "KeyF"];
const boostKeys = ["ShiftLeft", "ShiftRight"];
const flightKeys = new Set([...steerKeys, ...translateKeys, ...boostKeys]);
const fireKey = "Space";

// Standard-mapping gamepad buttons that act while held.
/** The left stick's click. */
const padBoost = 10;
const padFire = 1;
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

/** How far the view turns on foot per pixel of mouse movement, in radians, as in Stillpine. */
const lookGain = 0.0022;

const held = new Set<string>();
const actions: Action[] = [];
const mouseStick = { x: 0, y: 0 };
let mouseMoved = 0;
/** How far the mouse has turned the walker's view since the last read, in radians. */
const looked = { yaw: 0, pitch: 0 };
let lever = 0;
let intent: PilotIntent = { steer: false, translate: false };
let padPressed: boolean[] = [];
let padUsed = false;
let heldNow: Held[] = [];
/** Whether the left mouse button is held since a press with the mouse already captured, so the capturing click doesn't fire. */
let mouseFire = false;
/** How far the wheel has turned towards the next switch of guns, in pixels. */
let wheel = 0;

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

/** The connected gamepad, or null when there is none. */
export function firstPad(): Gamepad | null
{
    return navigator.getGamepads().find(pad => pad?.connected) ?? null;
}

/** What the captured mouse's other buttons ask for. */
const mouseActions: Partial<Record<number, Action>> = { 1: "flares", 2: "missile" };
/** How far the wheel turns for one switch, in pixels. */
const wheelStep = 60;

// The captured mouse's buttons and wheel are the weapons'.
function startMouseButtons(canvas: HTMLCanvasElement): void
{
    canvas.addEventListener("mousedown", event =>
    {
        if (document.pointerLockElement !== canvas) {return;}
        event.preventDefault();
        if (event.button === 0) {mouseFire = true;}
        const action = mouseActions[event.button];
        if (action) {actions.push(action);}
    });
    window.addEventListener("mouseup", event => { if (event.button === 0) {mouseFire = false;} });
    canvas.addEventListener("contextmenu", event => { event.preventDefault(); });
    canvas.addEventListener("wheel", event =>
    {
        if (document.pointerLockElement !== canvas) {return;}
        wheel = Math.sign(event.deltaY) === Math.sign(wheel) ? wheel + event.deltaY : event.deltaY;
        if (Math.abs(wheel) < wheelStep) {return;}
        wheel = 0;
        actions.push("gun");
    }, { passive: true });
}

/** Starts listening to the keyboard and mouse; clicking the canvas captures the mouse. */
export function startControls(canvas: HTMLCanvasElement): void
{
    window.addEventListener("keydown", event =>
    {
        const action = actionKeys.get(event.code);
        if (action && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) {actions.push(action);}
        // A focused button keeps its own space bar.
        if (event.code === fireKey ? (event.target as Element | null)?.tagName === "BUTTON" : !flightKeys.has(event.code)) {return;}
        event.preventDefault();
        // A key still down from before the menu or another window counts again only once pressed anew.
        if (!event.repeat) {held.add(event.code);}
    });
    window.addEventListener("keyup", event => held.delete(event.code));
    window.addEventListener("blur", () =>
    {
        held.clear();
        mouseFire = false;
    });
    startMouseButtons(canvas);
    canvas.addEventListener("click", () => { void capture(canvas); });
    document.addEventListener("mousemove", event =>
    {
        if (document.pointerLockElement !== canvas) {return;}
        mouseStick.x = clamp(mouseStick.x + event.movementX * mouseGain);
        mouseStick.y = clamp(mouseStick.y - event.movementY * mouseGain);
        mouseMoved += Math.abs(event.movementX) + Math.abs(event.movementY);
        looked.yaw -= event.movementX * lookGain;
        looked.pitch -= event.movementY * lookGain;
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

/** Whether the connected gamepad has been used, which is when the prompts name its buttons. */
export function padInUse(): boolean
{
    return padUsed;
}

/** What the pilot held down in the last read. */
export function heldControls(): readonly Held[]
{
    return heldNow;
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

/** Lets go of everything, as after the menu: held keys, waiting actions and the mouse stick; one-shot gamepad buttons held now count once pressed anew. The throttle lever stays. */
export function releaseControls(): void
{
    held.clear();
    mouseFire = false;
    actions.length = 0;
    centreMouse();
    mouseMoved = 0;
    takeLook();
    heldNow = [];
    padPressed = firstPad()?.buttons.map(b => b.pressed) ?? [];
}

/** Takes how far the mouse has turned the walker's view since the last call, in radians: yaw positive to the left, pitch up. */
export function takeLook(): { yaw: number; pitch: number }
{
    const taken = { ...looked };
    Object.assign(looked, { yaw: 0, pitch: 0 });
    return taken;
}

/** Reads the keys for walking: W and S or the arrows walk, A and D step aside, the arrows turn and Shift runs. The throttle lever stays as it is. */
export function readWalk(): WalkInput
{
    return {
        forward: clamp(key("KeyW") + key("ArrowUp") - key("KeyS") - key("ArrowDown")),
        strafe: key("KeyD") - key("KeyA"),
        turn: key("ArrowLeft") - key("ArrowRight"),
        run: boostKeys.some(code => held.has(code)),
    };
}

/** What the pilot deliberately touched in the last read. */
export function pilotIntent(): PilotIntent
{
    return intent;
}

/** Whether a stick is pushed beyond its noise. */
function beyond(v: number | undefined): boolean
{
    return Math.abs(v ?? 0) > intentZone;
}

function heldWay(value: number, more: Held, less: Held): Held[]
{
    if (value === 0) {return [];}
    return [value > 0 ? more : less];
}

// What the pilot deliberately touched since the last read, past the noise of a resting stick or mouse.
function readIntent(axes: readonly number[], buttons: readonly GamepadButton[]): PilotIntent
{
    const pad = [2, 3].some(i => beyond(axes[i])) || [padLT, padRT].some(i => beyond(buttons[i]?.value)) || [padLB, padRB].some(i => buttons[i]?.pressed === true);
    const moved = mouseMoved > intentPixels;
    mouseMoved = 0;
    return {
        steer: [...steerKeys, ...boostKeys].some(code => held.has(code)) || moved || pad || buttons[padBoost]?.pressed === true,
        translate: translateKeys.some(code => held.has(code)) || beyond(axes[0]) || beyond(axes[1]),
    };
}

/** Reads every device into one flight input; call once per frame with the frame's duration, how much left/right banks the ship, from 0 to 1, whether up puts the nose down, as in a plane, and whether the weapons are at hand, which some gamepad buttons are for then. */
export function readInput(dt: number, banking: number, planePitch: boolean, armed = false): FlightInput
{
    const pad = firstPad();
    const axes = pad?.axes ?? [];
    const buttons = pad?.buttons ?? [];
    const button = (i: number): number => buttons[i]?.value ?? 0;
    const pressed = buttons.map(b => b.pressed);
    for (const [i, action] of armed ? armedPadActions : padActions)
    {
        if (pressed[i] && !padPressed[i]) {actions.push(action);}
    }
    padPressed = pressed;
    padUsed = pad !== null && (padUsed || pressed.includes(true) || axes.slice(0, 4).some(beyond));

    intent = readIntent(axes, buttons);

    const push = key("KeyW") - key("KeyS") + button(padRT) - button(padLT);
    lever = clamp(lever + push * leverRate * dt);
    const stickUp = clamp(mouseStick.y - padAxis(axes[3]) + key("ArrowUp") - key("ArrowDown"));
    const input: FlightInput = {
        pitch: planePitch ? -stickUp : stickUp,
        yaw: clamp(mouseStick.x + padAxis(axes[2]) + key("ArrowRight") - key("ArrowLeft")),
        roll: clamp(key("KeyE") - key("KeyQ") + button(padRB) - button(padLB)),
        strafe: clamp(key("KeyD") - key("KeyA") + padAxis(axes[0])),
        lift: clamp(key("KeyR") - key("KeyF") - padAxis(axes[1])),
        throttle: lever,
        boost: boostKeys.some(code => held.has(code)) || buttons[padBoost]?.pressed === true,
        fire: key(fireKey) > 0 || (mouseFire && mouseCaptured()) || (armed && buttons[padFire]?.pressed === true),
    };
    heldNow = [...input.fire ? ["fire" as const] : [], ...heldWay(push, "throttleUp", "throttleDown"), ...heldWay(input.roll, "rollRight", "rollLeft"), ...heldWay(input.lift, "rise", "sink")];
    mouseStick.x *= Math.exp(-dt / (mouseReturn + (bankTuning.mouseReturn - mouseReturn) * banking));
    mouseStick.y *= Math.exp(-dt / mouseReturn);
    return input;
}
