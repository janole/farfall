import { Vector3 } from "three/webgpu";

import { showCockpit } from "./cockpit.ts";
import { features } from "./features.ts";
import type { FlightSettings, Ship } from "./flight.ts";
import { boostMeter, heightAboveGround, isLanded, referenceBody, shipTopSpeed } from "./flight.ts";
import type { FrameTimes } from "./frame-times.ts";
import { createFrameTimes } from "./frame-times.ts";
import type { PartState } from "./hud-layer.ts";
import { createHudLayer } from "./hud-layer.ts";
import { drawLead } from "./hud-lead.ts";
import type { LockView } from "./hud-lock.ts";
import { drawLock } from "./hud-lock.ts";
import type { HudMode } from "./hud-modes.ts";
import { nextHudMode } from "./hud-modes.ts";
import { noticePart } from "./hud-notice.ts";
import { fitOverlay, overlayContext } from "./hud-overlay.ts";
import type { HudPart } from "./hud-part.ts";
import { drawPlaces, placeCaption } from "./hud-places.ts";
import { drawScanner } from "./hud-scanner.ts";
import { statusPart } from "./hud-status.ts";
import type { EdgeLimits, Rect } from "./hud-target.ts";
import { drawTarget } from "./hud-target.ts";
import { green, loadFace } from "./looks.ts";
import { toScene } from "./origin.ts";
import type { Reading } from "./readings.ts";
import { attitude, distanceReading, horizonShare, signed, speedReading, tapeStep } from "./readings.ts";
import { camera, focalLength, viewBearing } from "./renderer.ts";
import type { PlacesView } from "./settlements/places.ts";
import { hudSize } from "./stillpine/hud-canvas.ts";
import { createPen } from "./stillpine/hud-pen.ts";
import { centreDistance, relative } from "./system.ts";
import { targetBody } from "./target.ts";
import type { Contact } from "./traffic.ts";
import { viewMode } from "./view.ts";
import { ownVitals } from "./vitals.ts";

// The flight HUD, on two 2D canvases over the picture, so the page never lays anything out for it.
// Marks tied to the world are drawn afresh each frame, still together with most instruments; the
// instruments listed in `parts` have the second canvas, each redrawn only when it changes
// (src/hud-part.ts has the contract). The horizon, pitch ladder, nose and velocity marks and the target sit where
// those directions really are in the picture, for either camera; the tapes read the ship. The
// horizon is the level through the ship, so from high up the planet's edge lies below it, and it
// fades out in space with the heading. The settlements round the ship have their names on them. With the combat HUD the scanner and the ship's own shields,
// hull and heat sit in the lower left corner and the lock gets its lead indicator. H cycles full,
// minimal and off, I shows the debug numbers.

const degree = Math.PI / 180;

// Sizes below are in HUD units: CSS pixels in a window of 1600 x 900, scaled with the window.
/** How far the tapes' lines are from the centre, and how far a tape reaches up and down. */
const tapeOffset = 400;
const tapeReach = 140;
/** The distance between two labels on a tape. */
const tapeSpacing = 56;
const readoutWidth = 88;
/** How far the bars beside the tapes are from the tapes' lines. */
const barOffset = 122;
/** Pitch rungs fade out over this range of distances from the centre. */
const ladderReach = [190, 260] as const;
const rungStep = 5;
/** The radar altimeter shows below this height above the ground, in metres. */
const radarTop = 1500;
/** How far the target's edge arrow stays above the window's lower edge, clear of the hint or of the glareshield. */
const edgeInset = { chase: 100, cockpit: 190 };
/** With the combat HUD, the edge arrows keep out of the scanner's corner, in HUD units from the lower left. */
const scannerCorner = { right: 680, top: 220 };

/** Every instrument that is a part; the others are still drawn here with the marks. */
const parts: readonly HudPart[] = features.combatHud ? [noticePart, statusPart] : [noticePart];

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
let debug = false;
let notice = { text: "", at: -Infinity };

const forward = new Vector3();
const right = new Vector3();
const top = new Vector3();
const up = new Vector3();
const direction = new Vector3();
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

function clamp(v: number, low: number, high: number): number
{
    return Math.max(low, Math.min(high, v));
}

// Where a direction is seen, in CSS pixels from the centre, or null behind the camera.
function seen(way: Vector3): { x: number; y: number } | null
{
    const { x, y, ahead } = viewBearing(way);
    return ahead ? { x: x * innerWidth / 2, y: -y * innerHeight / 2 } : null;
}

// The nose mark; returns where it is, or null when it is out of sight.
function drawNose(ship: Ship, s: number): { x: number; y: number } | null
{
    const at = seen(direction.set(0, 0, -1).applyQuaternion(ship.orientation));
    if (!at) {return null;}
    pen.line(path =>
    {
        for (const side of [-1, 1])
        {
            path.moveTo(at.x + side * 54 * s, at.y);
            path.lineTo(at.x + side * 34 * s, at.y);
            path.lineTo(at.x + side * 34 * s, at.y + 8 * s);
        }
    }, "hud", 2.2 * s);
    pen.fill(path => { path.arc(at.x, at.y, 1.8 * s, 0, 2 * Math.PI); }, "hud");
    return at;
}

// The way the ship moves: a circle with wings; flying backwards, a crossed circle where it came from.
function drawVelocity(ship: Ship, s: number): void
{
    if (ship.velocity.length() < 1) {return;}
    const ahead = seen(direction.copy(ship.velocity).normalize());
    const at = ahead ?? seen(direction.negate());
    if (!at) {return;}
    const r = 9 * s;
    pen.line(path =>
    {
        path.moveTo(at.x + r, at.y);
        path.arc(at.x, at.y, r, 0, 2 * Math.PI);
        if (ahead)
        {
            path.moveTo(at.x - r, at.y);
            path.lineTo(at.x - 2.4 * r, at.y);
            path.moveTo(at.x + r, at.y);
            path.lineTo(at.x + 2.4 * r, at.y);
            path.moveTo(at.x, at.y - r);
            path.lineTo(at.x, at.y - 2 * r);
            return;
        }
        const d = r * Math.SQRT1_2;
        path.moveTo(at.x - d, at.y - d);
        path.lineTo(at.x + d, at.y + d);
        path.moveTo(at.x + d, at.y - d);
        path.lineTo(at.x - d, at.y + d);
    }, "hud", 2 * s);
}

// One rung of the ladder, its ends bent towards the horizon; dashed below it, labelled in degrees.
function drawRung(angle: number, y: number, alpha: number, s: number): void
{
    // Past straight up or down the ladder comes back on the other side.
    const pitch = Math.abs(angle) > 90 ? Math.sign(angle) * 180 - angle : angle;
    const major = pitch % 10 === 0;
    const [inner, outer] = [70 * s, (major ? 130 : 100) * s];
    const bend = Math.sign(angle) * (Math.abs(angle) > 90 ? -1 : 1) * 8 * s;
    pen.line(path =>
    {
        for (const side of [-1, 1])
        {
            if (pitch > 0)
            {
                path.moveTo(side * inner, y);
                path.lineTo(side * outer, y);
            }
            else
            {
                const dash = (outer - inner) / (major ? 5 : 3);
                for (let x = inner; x < outer - 1e-3; x += 2 * dash)
                {
                    path.moveTo(side * x, y);
                    path.lineTo(side * (x + dash), y);
                }
            }
            path.moveTo(side * outer, y);
            path.lineTo(side * outer, y + bend);
        }
    }, "hud", 1.5 * s, { alpha });
    if (!major) {return;}
    for (const side of [-1, 1]) {pen.text(String(pitch), side * (outer + 20 * s), y, 13 * s, "hud", { alpha });}
}

// The horizon and the ladder as the camera sees them. Every rung's middle lies straight above or
// below the view's centre along the local up, so its place is exact at any bank.
function drawHorizon(alpha: number, s: number, rungs: boolean): void
{
    forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
    right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    top.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const { pitch, bank } = attitude(forward, right, top, up, up);
    const focal = focalLength();
    const place = (angle: number): number => -focal * Math.tan(angle * degree - pitch);
    const shown = (y: number): number => clamp((ladderReach[1] * s - Math.abs(y)) / ((ladderReach[1] - ladderReach[0]) * s), 0, 1);
    pen.turned(0, 0, -bank, () =>
    {
        const level = place(0);
        if (Math.abs(pitch) < 60 * degree && shown(level) > 0)
        {
            pen.line(path =>
            {
                for (const side of [-1, 1])
                {
                    path.moveTo(side * 70 * s, level);
                    path.lineTo(side * 290 * s, level);
                }
            }, "hud", 2 * s, { alpha: alpha * shown(level) });
        }
        if (!rungs) {return;}
        const span = Math.atan(ladderReach[1] * s / focal) / degree;
        const nose = pitch / degree;
        for (let angle = Math.ceil((nose - span) / rungStep) * rungStep; angle <= nose + span; angle += rungStep)
        {
            const y = place(angle);
            if (angle !== 0 && shown(y) > 0) {drawRung(angle, y, alpha * shown(y), s);}
        }
    });
}

function headingLabel(degrees: number): string
{
    const whole = (degrees % 360 + 360) % 360;
    return { 0: "N", 90: "E", 180: "S", 270: "W" }[whole] ?? String(whole).padStart(3, "0");
}

function drawHeading(ship: Ship, alpha: number, s: number): void
{
    forward.set(0, 0, -1).applyQuaternion(ship.orientation);
    right.set(1, 0, 0).applyQuaternion(ship.orientation);
    top.set(0, 1, 0).applyQuaternion(ship.orientation);
    const [x, y, z] = referenceBody().terrain.axis;
    const heading = attitude(forward, right, top, up, direction.set(x, y, z)).heading / degree;
    const line = -innerHeight / 2 + 62 * s;
    const [perDegree, reach] = [7 * s, 30];
    const first = Math.ceil((heading - reach) / 5) * 5;
    pen.line(path =>
    {
        for (let mark = first; mark <= heading + reach; mark += 5)
        {
            const at = (mark - heading) * perDegree;
            path.moveTo(at, line);
            path.lineTo(at, line - (mark % 10 === 0 ? 10 : 6) * s);
        }
        path.moveTo(-reach * perDegree, line);
        path.lineTo(reach * perDegree, line);
        path.moveTo(-7 * s, line + 10 * s);
        path.lineTo(0, line + 2 * s);
        path.lineTo(7 * s, line + 10 * s);
    }, "hud", 1.5 * s, { alpha });
    for (let mark = first; mark <= heading + reach; mark += 5)
    {
        if (mark % 10 !== 0) {continue;}
        const ending = clamp((reach - Math.abs(mark - heading)) / 4, 0, 1);
        pen.text(headingLabel(mark), (mark - heading) * perDegree, line - 20 * s, 13 * s, "hud", { alpha: alpha * ending });
    }
    pen.text(`${String(Math.round(heading) % 360).padStart(3, "0")}°`, 0, line + 22 * s, 17 * s, "hud", { alpha });
}

/** A vertical tape: where it stands, which side its labels are on and what it reads. */
interface Tape {
    x: number;
    side: -1 | 1;
    name: string;
    value: number;
    reading: Reading;
    /** The finest spacing of its labels. */
    least: number;
    /** The lowest value it has marks for. */
    from: number;
}

function drawTape({ x, side, name, value, reading, least, from }: Tape, s: number): void
{
    const step = tapeStep(value, least);
    const minor = step / 5;
    const span = tapeReach / tapeSpacing * step;
    const first = Math.ceil(Math.max(value - span, from) / minor);
    const last = Math.floor((value + span) / minor);
    const place = (mark: number): number => (value - mark * minor) / step * tapeSpacing * s;
    const gap = 19 * s;
    pen.line(path =>
    {
        path.moveTo(x, -tapeReach * s);
        path.lineTo(x, tapeReach * s);
        for (let mark = first; mark <= last; mark++)
        {
            const y = place(mark);
            if (Math.abs(y) < gap) {continue;}
            path.moveTo(x, y);
            path.lineTo(x + side * (mark % 5 === 0 ? 12 : 6) * s, y);
        }
        // The readout's box, its point on the line.
        const box = side * 10 * s;
        path.moveTo(x, 0);
        path.lineTo(x + box, -8 * s);
        path.lineTo(x + box, -15 * s);
        path.lineTo(x + box + side * readoutWidth * s, -15 * s);
        path.lineTo(x + box + side * readoutWidth * s, 15 * s);
        path.lineTo(x + box, 15 * s);
        path.lineTo(x + box, 8 * s);
        path.closePath();
    }, "hud", 1.5 * s);
    const align = side < 0 ? "right" : "left";
    for (let mark = Math.ceil(first / 5) * 5; mark <= last; mark += 5)
    {
        const y = place(mark);
        if (Math.abs(y) < gap + 5 * s) {continue;}
        const label = Number((mark * minor / reading.size).toFixed(3)).toLocaleString("en", { useGrouping: reading.size > 1 });
        pen.text(label, x + side * 18 * s, y, 13 * s, "hud", { align });
    }
    pen.text(reading.value, x + side * (10 + readoutWidth / 2) * s, 1 * s, 19 * s, "hud");
    pen.text(`${name} ${reading.unit}`, x, -(tapeReach + 16) * s, 13 * s, "hud", { align });
}

// The throttle lever: full ahead at the top, reverse below the long mark.
function drawThrottle(x: number, throttle: number, s: number): void
{
    const zero = 60 * s;
    const end = throttle >= 0 ? zero - throttle * (tapeReach + 60) * s : zero - throttle * (tapeReach - 60) * s;
    if (Math.abs(end - zero) > 0.5) {pen.fill(path => { path.rect(x - 8 * s, Math.min(zero, end), 8 * s, Math.abs(end - zero)); }, "hud", 0.85);}
    pen.line(path =>
    {
        path.rect(x - 8 * s, -tapeReach * s, 8 * s, 2 * tapeReach * s);
        path.moveTo(x - 14 * s, zero);
        path.lineTo(x, zero);
        path.moveTo(x - 14 * s, end);
        path.lineTo(x - 22 * s, end - 5 * s);
        path.lineTo(x - 22 * s, end + 5 * s);
        path.closePath();
    }, "hud", 1.3 * s);
    pen.text(`THR ${(throttle * 100).toFixed(0)}%`, x + 14 * s, -(tapeReach + 16) * s, 13 * s, "hud", { align: "right" });
}

// Height above the ground as a column over hatched ground, finer towards the bottom.
function drawRadar(x: number, height: number, s: number): void
{
    const alpha = clamp((radarTop - height) / (radarTop * 0.2), 0, 1);
    if (alpha === 0) {return;}
    const place = (h: number): number => (tapeReach - 2 * tapeReach * Math.sqrt(clamp(h / radarTop, 0, 1))) * s;
    const ground = place(0);
    pen.fill(path => { path.rect(x, place(height), 8 * s, ground - place(height)); }, "hud", alpha * 0.85);
    pen.line(path =>
    {
        for (const mark of [50, 200, 500, 1000])
        {
            path.moveTo(x, place(mark));
            path.lineTo(x + 14 * s, place(mark));
        }
        path.rect(x, place(radarTop), 8 * s, ground - place(radarTop));
        for (let i = 0; i < 4; i++)
        {
            path.moveTo(x + (i * 7 - 6) * s, ground + 1 * s);
            path.lineTo(x + (i * 7 - 12) * s, ground + 8 * s);
        }
    }, "hud", 1.3 * s, { alpha });
    for (const mark of [50, 200, 500, 1000]) {pen.text(String(mark), x + 18 * s, place(mark), 11 * s, "hud", { align: "left", alpha });}
    pen.text(`RDR ${height.toFixed(0)} m`, x, (tapeReach + 20) * s, 15 * s, "hud", { align: "left", alpha });
}

/** The width of the boost meter's bar. */
const boostWidth = 64;

// The combat drive's boost: a bar of the charge left, labelled while boosting or cooling down.
function drawBoost(x: number, y: number, s: number): void
{
    const { charge, cooling, active } = boostMeter();
    const alpha = cooling ? 0.5 : 1;
    const left = x - boostWidth * s;
    if (charge > 0) {pen.fill(path => { path.rect(left, y - 4 * s, boostWidth * charge * s, 6 * s); }, "hud", 0.85 * alpha);}
    pen.line(path => { path.rect(left, y - 4 * s, boostWidth * s, 6 * s); }, "hud", 1.2 * s, { alpha });
    const label = cooling ? "COOLING" : active ? "BOOST ▶" : "BOOST";
    pen.text(label, left - 8 * s, y, 13 * s, "hud", { align: "right", alpha });
}

function stateLines(settings: FlightSettings): string[]
{
    const lines = [settings.mode === "assisted" ? "FA ON" : "FA OFF", settings.drive === "combat" ? "COMBAT" : "CRUISE"];
    if (isLanded()) {lines.push("LANDED");}
    if (!settings.gravity) {lines.push("GRAVITY OFF");}
    if (!settings.air) {lines.push("DRAG OFF");}
    return lines;
}

// How far the tapes stand from the middle: narrow windows pull them in, as long as they stay clear of it.
function tapesAt(s: number): number
{
    return Math.max(Math.min(tapeOffset * s, innerWidth / 2 - 180 * s), 200 * s);
}

// The parts of the HUD the tapes and the bars beside them take.
function instrumentRects(s: number): Rect[]
{
    const [inner, outer, high] = [tapesAt(s), tapesAt(s) + (barOffset + 50) * s, (tapeReach + 30) * s];
    return [{ left: -outer, right: -inner, top: -high, bottom: high }, { left: inner, right: outer, top: -high, bottom: high }];
}

function drawInstruments(ship: Ship, height: number, throttle: number, settings: FlightSettings, s: number): void
{
    const body = referenceBody();
    const x = tapesAt(s);
    const speed = ship.velocity.length();
    const altitude = centreDistance(body, ship.position) - body.radius - (body.terrain.seaLevel ?? 0);
    drawTape({ x: -x, side: -1, name: "SPD", value: speed, reading: speedReading(speed), least: 10, from: 0 }, s);
    drawTape({ x, side: 1, name: "ALT", value: altitude, reading: distanceReading(altitude), least: 20, from: -Infinity }, s);
    drawThrottle(-x - barOffset * s, throttle, s);
    drawRadar(x + barOffset * s, height, s);

    const under = (tapeReach + 20) * s;
    const limit = speedReading(shipTopSpeed(ship.position, settings));
    pen.text(`MAX ${limit.value} ${limit.unit}`, -x, under, 13 * s, "hud", { align: "right" });
    const lines = stateLines(settings);
    lines.forEach((line, i) =>
    {
        pen.text(line, -x, under + (i + 1) * 20 * s, 15 * s, "hud", { align: "right" });
    });
    if (settings.drive === "combat") {drawBoost(-x, under + (lines.length + 1) * 20 * s, s);}
    const climb = speedReading(ship.velocity.dot(up));
    pen.text(`V/S ${signed(climb)} ${climb.unit}`, x, under, 13 * s, "hud", { align: "left" });
    pen.text(body.name.toUpperCase(), x, under + 20 * s, 15 * s, "hud", { align: "left" });
}

function drawReadouts(ship: Ship, height: number, s: number): void
{
    const speed = speedReading(ship.velocity.length());
    const above = distanceReading(height);
    pen.text(`${speed.value} ${speed.unit}`, -310 * s, 0, 17 * s, "hud", { align: "right" });
    pen.text(`${above.value} ${above.unit}`, 310 * s, 0, 17 * s, "hud", { align: "left" });
}

function drawContact({ position, kind, distance, span }: Contact, s: number, full: boolean): void
{
    const { x, y, ahead } = viewBearing(position);
    if (!ahead || Math.abs(x) >= 1 || Math.abs(y) >= 1) {return;}
    const px = x * innerWidth / 2;
    const py = -y * innerHeight / 2 + Math.max(12 * s, focalLength() * span * 0.55 / Math.max(distance, 1));
    const role = "hudTraffic";
    pen.line(path =>
    {
        path.moveTo(px - 5 * s, py);
        path.lineTo(px, py + 4 * s);
        path.lineTo(px + 5 * s, py);
    }, role, 1.6 * s);
    if (!full) {return;}
    const range = distanceReading(distance);
    pen.text(`${kind.toUpperCase()}  ${range.value} ${range.unit}`, px, py + 16 * s, 13 * s, role);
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

/** Draws the HUD for the ship's drawn pose; call once per frame after the camera is placed. The locked contact, if any, gets its own mark instead of a chevron. */
export function drawHud(ship: Ship, throttle: number, settings: FlightSettings, contacts: readonly Contact[], lock: LockView | null, places: PlacesView | null): void
{
    const started = performance.now();
    const size = hudSize(innerWidth, innerHeight, devicePixelRatio);
    showCockpit(viewMode() === "cockpit" && mode !== "off", size);
    fitOverlay(marks, size);
    marks.clearRect(-innerWidth / 2, -innerHeight / 2, innerWidth, innerHeight);
    drawMarks(size.unit, ship, throttle, settings, contacts, lock, places);
    layer.update({ mode, now: started, vitals: ownVitals(), notice }, size);
    times.add(performance.now() - started);
}

function drawMarks(s: number, ship: Ship, throttle: number, settings: FlightSettings, contacts: readonly Contact[], lock: LockView | null, places: PlacesView | null): void
{
    if (mode === "off") {return;}
    const full = mode === "full";
    const body = referenceBody();
    const height = heightAboveGround(ship.position);
    const { x, y, z } = relative(body, ship.position);
    up.set(x, y, z).normalize();
    const near = horizonShare(height / body.radius);
    if (near > 0)
    {
        drawHorizon(near * (full ? 0.9 : 0.6), s, full);
        if (full) {drawHeading(ship, near, s);}
    }
    for (const contact of contacts)
    {
        if (contact.listed && contact.route !== lock?.route) {drawContact(contact, s, full);}
    }
    const sight = drawNose(ship, s);
    drawVelocity(ship, s);
    if (full) {drawInstruments(ship, height, throttle, settings, s);}
    else {drawReadouts(ship, height, s);}
    // Down at the target there is nothing left to point at: its centre is below the ground.
    const edge = edgeLimits();
    if (targetBody() !== body || near < 1) {drawTarget(pen, ship, s, !full, edge);}
    drawFound(places, lock, s, full, edge, sight);
    if (features.combatHud) {drawCombat(ship, contacts, lock, places, s, full);}
}

// What the ship has found: the settlements round it and the locked contact.
function drawFound(places: PlacesView | null, lock: LockView | null, s: number, full: boolean, edge: EdgeLimits, sight: { x: number; y: number } | null): void
{
    if (places) {drawPlaces(pen, places, s, full, edge, sight, instrumentRects(s));}
    if (lock) {drawLock(pen, lock, s, full, edge, sight);}
}

// Where the edge arrows may go.
function edgeLimits(): EdgeLimits
{
    return { bottom: edgeInset[viewMode()], corner: features.combatHud ? scannerCorner : null };
}

// The combat HUD's parts: the lead on the lock, the scanner and the ship's own state.
function drawCombat(ship: Ship, contacts: readonly Contact[], lock: LockView | null, places: PlacesView | null, s: number, full: boolean): void
{
    if (lock) {drawLead(pen, lock, ship.orientation, s, full);}
    const place = places && { ...places.pad ?? places.picked, caption: placeCaption(places) };
    drawScanner(pen, { contacts, ship: toScene(ship.position, shipAt), orientation: ship.orientation, locked: lock?.route.id ?? null, place }, s, full);
}
