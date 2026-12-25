import { Vector3 } from "three/webgpu";

import { features } from "./features.ts";
import type { FlightSettings, Ship } from "./flight.ts";
import { referenceBody } from "./flight.ts";
import type { FrameTimes } from "./frame-times.ts";
import { createFrameTimes } from "./frame-times.ts";
import { radarPart, throttlePart } from "./hud-columns.ts";
import type { FlightReadings } from "./hud-flight.ts";
import { readFlight, upAt } from "./hud-flight.ts";
import { headingPart } from "./hud-heading.ts";
import type { PartState } from "./hud-layer.ts";
import { createHudLayer } from "./hud-layer.ts";
import { drawLead } from "./hud-lead.ts";
import type { LockView } from "./hud-lock.ts";
import { drawLock } from "./hud-lock.ts";
import { drawContact, drawHorizon, drawNose, drawVelocity } from "./hud-marks.ts";
import type { HudMode } from "./hud-modes.ts";
import { nextHudMode } from "./hud-modes.ts";
import { noticePart } from "./hud-notice.ts";
import { fitOverlay, overlayContext } from "./hud-overlay.ts";
import type { HudPart } from "./hud-part.ts";
import { drawPlaces, placeCaption } from "./hud-places.ts";
import { readoutsPart } from "./hud-readouts.ts";
import { scannerPart } from "./hud-scanner.ts";
import { climbPart, statePart } from "./hud-state.ts";
import { statusPart } from "./hud-status.ts";
import { altitudePart, speedPart } from "./hud-tapes.ts";
import type { EdgeLimits, Rect } from "./hud-target.ts";
import { drawTarget } from "./hud-target.ts";
import { tripPart, tripWordPart } from "./hud-trip.ts";
import { green, loadFace } from "./looks.ts";
import { toScene } from "./origin.ts";
import type { PlacesView } from "./settlements/places.ts";
import { hudSize } from "./stillpine/hud-canvas.ts";
import { createPen } from "./stillpine/hud-pen.ts";
import { targetBody } from "./target.ts";
import type { Contact } from "./traffic.ts";
import { createTripWatch } from "./trip.ts";
import { ownVitals } from "./vitals.ts";

// The flight HUD, on two 2D canvases over the picture, so the page never lays anything out for it.
// Marks tied to the world are drawn afresh each frame, exactly where they are in the picture: the
// horizon and pitch ladder, nose and velocity (src/hud-marks.ts), the target, the settlements, the
// lock and its lead. The instruments listed in `parts` have the second canvas, each redrawn only
// when it changes (src/hud-part.ts has the contract), and the marks' names keep off the boxes they
// report. This module puts the two together and draws nothing itself. H cycles full, minimal and
// off, I shows the debug numbers.

/** How far the target's edge arrow stays above the window's lower edge, clear of the hint, in HUD units. */
const edgeInset = 100;
/** The room edge arrows keep to the instruments in the lower left corner, beside and above them, in HUD units. */
const cornerRoom = { beside: 44, above: 16 };

/** Every instrument, from back to front. */
const parts: readonly HudPart[] = [
    headingPart, speedPart, altitudePart, throttlePart, radarPart, statePart, climbPart, readoutsPart,
    ...features.combatHud ? [scannerPart, statusPart] : [],
    tripPart, tripWordPart,
    noticePart,
];

const look = green;
const marks = overlayContext("#hud-marks");
const pen = createPen(marks, look);
const layer = createHudLayer(overlayContext("#hud-parts"), parts, look);
loadFace(look).then(loaded =>
{
    // Until it arrives the system's typeface stands in.
    if (!loaded) {return;}
    pen.restyle(look);
    layer.restyle(look);
}).catch((error: unknown) => { console.warn("Drawing the HUD without its typeface", error); });

let mode: HudMode = "full";
/** The instruments' size, on top of what the window asks for. */
let scale = 1;
let debug = false;
let notice = { text: "", at: -Infinity };

const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
const watchTrip = createTripWatch();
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

/** For the checks: the mode, and since the last reset how often each part was drawn and the main-thread time per frame for both canvases. */
export function hudState(): { mode: HudMode; parts: Record<string, PartState> } & FrameTimes
{
    return { mode, parts: layer.state(), ...times.read() };
}

/** Starts hudState's counts and times afresh. */
export function resetHudState(): void
{
    layer.resetCounts();
    times.reset();
}

/** Draws the HUD for the ship's drawn pose; call once per frame, with the scene's time in seconds, after the camera is placed. The locked contact, if any, gets its own mark instead of a chevron. */
export function drawHud(ship: Ship, throttle: number, settings: FlightSettings, contacts: readonly Contact[], lock: LockView | null, places: PlacesView | null, time: number): void
{
    const started = performance.now();
    const flight = readFlight(ship, throttle, settings);
    const place = places && { ...places.pad ?? places.picked, caption: placeCaption(places) };
    const scanner = { contacts, ship: toScene(ship.position, shipAt), orientation: ship.orientation, locked: lock?.route.id ?? null, place };
    const size = hudSize(innerWidth, innerHeight, devicePixelRatio, scale);
    layer.update({ mode, now: started, flight, scanner, vitals: ownVitals(), trip: watchTrip(flight, time), calm: lessMotion.matches, notice }, size);
    const plain = hudSize(innerWidth, innerHeight, devicePixelRatio);
    fitOverlay(marks, plain);
    marks.clearRect(-innerWidth / 2, -innerHeight / 2, innerWidth, innerHeight);
    if (mode !== "off") {drawMarks(plain.unit, ship, flight, contacts, lock, places);}
    times.add(performance.now() - started);
}

function drawMarks(s: number, ship: Ship, flight: FlightReadings, contacts: readonly Contact[], lock: LockView | null, places: PlacesView | null): void
{
    const full = mode === "full";
    if (flight.near > 0) {drawHorizon(pen, upAt(ship), flight.near * (full ? 0.9 : 0.6), s, full);}
    for (const contact of contacts)
    {
        if (contact.listed && contact.route !== lock?.route) {drawContact(pen, contact, s, full);}
    }
    const sight = drawNose(pen, ship, s);
    drawVelocity(pen, ship, s);
    const instruments = instrumentRects();
    const edge = edgeLimits(instruments, s);
    // Down at the target there is nothing left to point at: its centre is below the ground.
    if (targetBody() !== referenceBody() || flight.near < 1) {drawTarget(pen, ship, s, !full, edge);}
    if (places) {drawPlaces(pen, places, s, full, edge, sight, Object.values(instruments));}
    if (!lock) {return;}
    drawLock(pen, lock, s, full, edge, sight);
    if (features.combatHud) {drawLead(pen, lock, ship.orientation, s, full);}
}

// The parts of the picture the instruments take, from the window's centre. Names may lie under a
// notice, which is gone in a moment.
function instrumentRects(): Record<string, Rect>
{
    const [x, y] = [innerWidth / 2, innerHeight / 2];
    const boxes = Object.entries(layer.boxes(Math.min(devicePixelRatio, 2))).filter(([name]) => name !== noticePart.name);
    return Object.fromEntries(boxes.map(([name, { left, right, top, bottom }]) => [name, { left: left - x, right: right - x, top: top - y, bottom: bottom - y }]));
}

// Where names and edge arrows may go: not over the arc of a trip, and the arrows not into the corner
// with the scanner and the ship's state.
function edgeLimits({ scanner, status, trip }: Partial<Record<string, Rect>>, s: number): EdgeLimits
{
    const corner = scanner && status && {
        right: (Math.max(scanner.right, status.right) + innerWidth / 2) / s + cornerRoom.beside,
        top: (innerHeight / 2 - Math.min(scanner.top, status.top)) / s + cornerRoom.above,
    };
    return { bottom: edgeInset, corner: corner ?? null, arc: trip ?? null };
}
