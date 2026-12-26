import { Vector3 } from "three/webgpu";

import type { WeaponsView } from "./combat/combat.ts";
import { weapons } from "./combat/combat.ts";
import { guns } from "./combat/guns.ts";
import { features } from "./features.ts";
import type { FlightSettings, Ship } from "./flight.ts";
import { referenceBody } from "./flight.ts";
import type { FrameTimes } from "./frame-times.ts";
import { createFrameTimes } from "./frame-times.ts";
import { createGroundMap } from "./ground-map.ts";
import type { EdgeLimits, Rect } from "./hud-callouts.ts";
import type { FlightReadings } from "./hud-flight.ts";
import { readFlight, upAt } from "./hud-flight.ts";
import type { IncomingView } from "./hud-incoming.ts";
import { drawIncoming } from "./hud-incoming.ts";
import { instruments } from "./hud-instruments.ts";
import type { PartState } from "./hud-layer.ts";
import { createHudLayer } from "./hud-layer.ts";
import { drawLead } from "./hud-lead.ts";
import type { LockView } from "./hud-lock.ts";
import { drawLock } from "./hud-lock.ts";
import { drawContact, drawHorizon, drawLadderNumbers, drawNose, drawVelocity } from "./hud-marks.ts";
import type { HudMode } from "./hud-modes.ts";
import { nextHudMode } from "./hud-modes.ts";
import { createHudMotion } from "./hud-motion.ts";
import { noticeName } from "./hud-notice.ts";
import { fitOverlay, overlayContext, overlayElement } from "./hud-overlay.ts";
import { drawPlaces, placeCaption } from "./hud-places.ts";
import { drawTarget } from "./hud-target.ts";
import type { Look } from "./looks.ts";
import { defaultLook, loadFace, looks } from "./looks.ts";
import { toScene } from "./origin.ts";
import type { HudRole, LookName } from "./palette.ts";
import type { PlacesView } from "./settlements/places.ts";
import { hudSize } from "./stillpine/hud-canvas.ts";
import { createPen } from "./stillpine/hud-pen.ts";
import { targetBody } from "./target.ts";
import type { Contact } from "./traffic.ts";
import { createTripWatch } from "./trip.ts";
import { ownVitals } from "./vitals.ts";

// The flight HUD, on three 2D canvases over the picture, so the page never lays anything out for it.
// Marks tied to the world are drawn afresh each frame, exactly where they are in the picture: the
// horizon and pitch ladder, nose and velocity (src/hud-marks.ts), the target, the settlements, the
// lock and its lead. The instruments, listed per look in src/hud-instruments.ts, are on a canvas over
// a backdrop, each redrawn only when it changes (src/hud-part.ts has the contract), and the marks'
// names keep off the boxes they report. Both sway with the ship by a transform, which draws nothing
// again, and so does the ground map's picture between them (src/ground-map.ts). This module puts it
// all together and draws nothing itself. H cycles full, minimal and off, I shows the debug numbers.

/** How far edge arrows stay above the window's lower edge, in HUD units. */
const edgeInset = 100;
/** The room edge arrows keep to the instruments in the lower left corner, beside and above them, in HUD units. */
const cornerRoom = { beside: 44, above: 16 };

let look: Look = looks[defaultLook];
const marks = overlayContext("#hud-marks");
const pen = createPen<HudRole, Look>(marks, look);
/** Holds the canvases of the instruments, which sway together. */
const mount = overlayElement("#hud-instruments");
const backdrop = createHudLayer(overlayContext("#hud-backdrop"), instruments[look.name].backdrop, look);
const layer = createHudLayer(overlayContext("#hud-parts"), instruments[look.name].parts, look);
/** The ground between the two, for the map. */
const groundMap = createGroundMap();

function restyle(): void
{
    pen.restyle(look);
    backdrop.restyle(look, instruments[look.name].backdrop);
    layer.restyle(look, instruments[look.name].parts);
}

/** The look the HUD is drawn in. */
export function hudLook(): LookName
{
    return look.name;
}

/** Changes the look at once; resolves when its typeface is in as well, or can't be had. Until then the system's stands in. */
export async function setHudLook(name: LookName): Promise<void>
{
    look = looks[name];
    restyle();
    try
    {
        // By then the player may have moved on to another look.
        if (await loadFace(looks[name]) && look.name === name) {restyle();}
    }
    catch (error) {console.warn(`Drawing the HUD without the typeface of ${looks[name].title}`, error);}
}

let mode: HudMode = "full";
/** The instruments' size, on top of what the window asks for. */
let scale = 1;
let debug = false;
/** Whether the player isn't flying, so nothing but notices shows. */
let resting = false;
let notice = { text: "", at: -Infinity };

const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
const watchTrip = createTripWatch();
const motion = createHudMotion();
/** How far the instruments are out of place now, in CSS pixels. */
let sway = { x: 0, y: 0 };
let opacity = 1;
const shipAt = new Vector3();

/** Shows more or less of the HUD. */
export function setHud(next: HudMode): void
{
    mode = next;
}

/** How much of the HUD is shown. */
export function hudMode(): HudMode
{
    return mode;
}

/** Hides the flight HUD but for notices while the player isn't flying; the mode stays what it was. */
export function restHud(on: boolean): void
{
    resting = on;
}

/** Makes the instruments larger or smaller, 1 being their own size; the marks in the world keep theirs. */
export function setHudScale(next: number): void
{
    scale = next;
}

/** How large the instruments are. */
export function hudScale(): number
{
    return scale;
}

/** Whether the debug numbers are shown. */
export function debugShown(): boolean
{
    return debug;
}

/** Shows a short notice for a moment, such as a changed setting; also with the HUD off. */
export function announce(text: string): void
{
    notice = { text, at: performance.now() };
}

/** Starts listening to the HUD's own keys; `choose` takes the mode the player changes to. */
export function startHud(choose: (mode: HudMode) => void): void
{
    window.addEventListener("keydown", event =>
    {
        if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) {return;}
        if (event.code === "KeyH") {choose(nextHudMode(mode));}
        else if (event.code === "KeyI") {debug = !debug;}
    });
}

const times = createFrameTimes();

/** For the checks: the mode, and since the last reset how often each part was drawn and the main-thread time per frame for all canvases. */
export function hudState(): { mode: HudMode; look: LookName; parts: Record<string, PartState> } & FrameTimes
{
    return { mode, look: look.name, parts: { ...backdrop.state(), ...layer.state() }, ...times.read() };
}

/** For the checks: what the ground map showed in the last frame, or null. */
export const groundMapState = groundMap.state;

/** Starts hudState's counts and times afresh. */
export function resetHudState(): void
{
    backdrop.resetCounts();
    layer.resetCounts();
    times.reset();
}

/** Draws the HUD for the ship's drawn pose; call once per frame, with the scene's time in seconds, after the camera is placed. The locked contact, if any, gets its own mark instead of a chevron, missiles coming in a warning; the marks' names and arrows keep off the room the key prompts take, in CSS pixels from the window's centre. */
export function drawHud(ship: Ship, throttle: number, settings: FlightSettings, contacts: readonly Contact[], lock: LockView | null, places: PlacesView | null, time: number, prompts: Rect | null = null, incoming: readonly IncomingView[] = []): void
{
    const started = performance.now();
    const flight = readFlight(ship, throttle, settings);
    const place = places && { ...places.pad ?? places.picked, caption: placeCaption(places, look) };
    const scanner = { contacts, ship: toScene(ship.position, shipAt), orientation: ship.orientation, locked: lock?.route.id ?? null, place };
    const size = hudSize(innerWidth, innerHeight, devicePixelRatio, scale);
    const calm = lessMotion.matches;
    motion.step(ship, time, started, calm);
    const shown = resting ? "off" : mode;
    if (shown !== "full") {groundMap.hide();}
    const ground = shown === "full" ? groundMap.update(ship, flight.height, places, look, size, started) : null;
    const sweep = look.moves && !calm ? motion.sweep() : 1;
    const armed = features.combat && settings.drive === "combat" ? weapons() : null;
    const frame = { mode: shown, now: started, flight, scanner, ground, vitals: ownVitals(), weapons: armed, trip: watchTrip(flight, time), calm, sweep, notice };
    backdrop.update(frame, size);
    layer.update(frame, size);
    moveInstruments(size.unit, sweep);
    const plain = hudSize(innerWidth, innerHeight, devicePixelRatio);
    fitOverlay(marks, plain);
    marks.clearRect(-innerWidth / 2, -innerHeight / 2, innerWidth, innerHeight);
    if (shown !== "off") {drawMarks(plain.unit, ship, flight, contacts, lock, places, prompts, ground !== null, armed, incoming);}
    times.add(performance.now() - started);
}

/** The steps the instruments sway in, in CSS pixels. */
const swayStep = 0.25;

// Moves both canvases of the instruments at once, and brings them in from nothing at the start.
function moveInstruments(unit: number, sweep: number): void
{
    const { x, y } = look.moves ? motion.sway() : { x: 0, y: 0 };
    const next = { x: Math.round(x * unit / swayStep) * swayStep, y: Math.round(y * unit / swayStep) * swayStep };
    if (next.x !== sway.x || next.y !== sway.y)
    {
        sway = next;
        mount.style.transform = `translate(${String(sway.x)}px, ${String(sway.y)}px)`;
    }
    const shown = Math.min(1, sweep * 2);
    if (shown === opacity) {return;}
    opacity = shown;
    mount.style.opacity = String(shown);
}

function drawMarks(s: number, ship: Ship, flight: FlightReadings, contacts: readonly Contact[], lock: LockView | null, places: PlacesView | null, prompts: Rect | null, mapped: boolean, armed: WeaponsView | null, incoming: readonly IncomingView[]): void
{
    const full = mode === "full";
    const ladder = flight.near > 0 ? drawHorizon(pen, upAt(ship), flight.near * (full ? 0.9 : 0.6), s, full) : null;
    for (const contact of contacts)
    {
        if (contact.listed && contact.route !== lock?.route) {drawContact(pen, contact, s, full);}
    }
    const sight = drawNose(pen, ship, s);
    drawVelocity(pen, ship, s);
    const instruments = instrumentRects();
    const edge = edgeLimits(instruments, prompts, s);
    // Low enough for the ground map, the way to another planet is of no use yet, only its name and distance.
    // Down at the target there is nothing left to point at: its centre is below the ground.
    const target = targetBody() !== referenceBody() || flight.near < 1 ? drawTarget(pen, ship, s, !full || mapped, edge) : null;
    const names = places ? drawPlaces(pen, places, s, full, edge, sight, target, [...Object.values(instruments), ...prompts ? [prompts] : []]) : [];
    if (ladder) {drawLadderNumbers(pen, ladder, names, s);}
    if (lock)
    {
        drawLock(pen, lock, s, full, edge, sight);
        if (features.combatHud) {drawLead(pen, lock, guns[armed?.gun ?? "cannon"], ship.orientation, s, full);}
    }
    drawIncoming(pen, incoming, s, edge);
}

// The parts of the picture the instruments take, from the window's centre. Names may lie under a
// notice, which is gone in a moment.
function instrumentRects(): Record<string, Rect>
{
    const [x, y] = [innerWidth / 2, innerHeight / 2];
    const boxes = Object.entries(layer.boxes(Math.min(devicePixelRatio, 2))).filter(([name]) => name !== noticeName);
    return Object.fromEntries(boxes.map(([name, { left, right, top, bottom }]) => [name, { left: left - x + sway.x, right: right - x + sway.x, top: top - y + sway.y, bottom: bottom - y + sway.y }]));
}

// Where names and edge arrows may go: not over the arc of a trip, and the arrows not into the corner
// with the scanner and the ship's state.
function edgeLimits({ scanner, status, weapons: row, trip, map }: Partial<Record<string, Rect>>, prompts: Rect | null, s: number): EdgeLimits
{
    // Where the ship's state is round the middle instead, the arrows stay above it.
    const foot = status && status.left < 0 && status.right > 0 ? status : null;
    const over = row && !foot ? row.top : Infinity;
    const corner = scanner && status && {
        right: (Math.max(scanner.right, foot ? scanner.right : status.right) + innerWidth / 2) / s + cornerRoom.beside,
        top: (innerHeight / 2 - Math.min(scanner.top, foot ? scanner.top : status.top, over)) / s + cornerRoom.above,
    };
    return { bottom: edgeInset, corner: corner ?? null, arc: trip ?? null, feet: [foot, foot && row, map].filter(rect => rect !== null && rect !== undefined), prompts };
}
