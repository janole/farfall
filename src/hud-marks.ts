import { Vector3 } from "three/webgpu";

import type { Ship } from "./flight.ts";
import type { Rect } from "./hud-callouts.ts";
import { contactRole, overlap } from "./hud-callouts.ts";
import type { HudPen } from "./looks.ts";
import { worded } from "./looks.ts";
import type { Vec } from "./readings.ts";
import { attitude, distanceReading } from "./readings.ts";
import { camera, focalLength, viewBearing } from "./renderer.ts";
import type { Contact } from "./traffic.ts";

// The flight's own marks in the world, each where its direction really is in the picture, for either
// camera: the horizon with the pitch ladder, the nose, the way the ship moves and nearby traffic.
// Places are in CSS pixels from the middle of the window, `s` is the size of a HUD unit.

const degree = Math.PI / 180;
/** Pitch rungs fade out over this range of distances from the centre, in HUD units. */
const ladderReach = [190, 260] as const;
const rungStep = 5;

const forward = new Vector3();
const right = new Vector3();
const top = new Vector3();
const direction = new Vector3();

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

/** Draws the nose mark; returns where it is, or null when it is out of sight. */
export function drawNose(pen: HudPen, ship: Ship, s: number): { x: number; y: number } | null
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
    }, "hudInk", pen.style().marks.noseWidth * s);
    pen.fill(path => { path.arc(at.x, at.y, 1.8 * s, 0, 2 * Math.PI); }, "hudInk");
    return at;
}

/** Draws the way the ship moves: a circle with wings; flying backwards, a crossed circle where it came from. */
export function drawVelocity(pen: HudPen, ship: Ship, s: number): void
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
    }, "hud", pen.style().marks.velocityWidth * s);
}

// One rung of the ladder, its ends bent towards the horizon; dashed below it, every other one with its
// degrees added to the numbers.
function drawRung(pen: HudPen, angle: number, y: number, alpha: number, s: number, numbers: RungNumber[]): void
{
    // Past straight up or down the ladder comes back on the other side.
    const pitch = Math.abs(angle) > 90 ? Math.sign(angle) * 180 - angle : angle;
    const major = pitch % 10 === 0;
    const { horizon: { role, bold } } = pen.style().marks;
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
    }, role, 1.5 * bold * s, { alpha });
    if (!major) {return;}
    for (const side of [-1, 1]) {numbers.push({ text: String(pitch), x: side * (outer + 20 * s), y, alpha });}
}

/** A number at an end of a rung, placed as if the ship were level. */
interface RungNumber
{
    text: string;
    x: number;
    y: number;
    alpha: number;
}

/** The ladder's numbers, for drawing once the names are placed. */
export interface LadderNumbers
{
    bank: number;
    numbers: RungNumber[];
}

/** Draws the ladder's numbers but those that would run into one of the names. */
export function drawLadderNumbers(pen: HudPen, { bank, numbers }: LadderNumbers, names: readonly Rect[], s: number): void
{
    const { horizon: { role }, text: { rest } } = pen.style().marks;
    const [cos, sin] = [Math.cos(bank), Math.sin(bank)];
    const free = numbers.filter(({ x, y }) =>
    {
        const [px, py] = [x * cos + y * sin, y * cos - x * sin];
        const room = rest * s;
        return !names.some(name => overlap(name, { left: px - room, right: px + room, top: py - room / 2, bottom: py + room / 2 }));
    });
    pen.turned(0, 0, -bank, () => { for (const { text, x, y, alpha } of free) {pen.text(text, x, y, rest * s, role, { alpha });} });
}

// Every rung's middle lies straight above or below the view's centre along the local up, so its
// place is exact at any bank.
/** Draws the horizon, and the ladder if wanted, as the camera sees them; returns the ladder's numbers, not drawn yet. */
export function drawHorizon(pen: HudPen, up: Vec, alpha: number, s: number, rungs: boolean): LadderNumbers
{
    const numbers: RungNumber[] = [];
    forward.set(0, 0, -1).applyQuaternion(camera.quaternion);
    right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    top.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const { pitch, bank } = attitude(forward, right, top, up, up);
    const { role, bold, ends, edge } = pen.style().marks.horizon;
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
                    if (!ends) {continue;}
                    path.moveTo(side * 290 * s, level - 5 * s);
                    path.lineTo(side * 290 * s, level + 5 * s);
                }
            }, role, 2 * bold * s, { alpha: alpha * shown(level), edge });
        }
        if (!rungs) {return;}
        const span = Math.atan(ladderReach[1] * s / focal) / degree;
        const nose = pitch / degree;
        for (let angle = Math.ceil((nose - span) / rungStep) * rungStep; angle <= nose + span; angle += rungStep)
        {
            const y = place(angle);
            if (angle !== 0 && shown(y) > 0) {drawRung(pen, angle, y, alpha * shown(y), s, numbers);}
        }
    });
    return { bank, numbers };
}

/** Draws a contact's chevron, in the full HUD with its kind and range. */
export function drawContact(pen: HudPen, { position, kind, distance, span }: Contact, s: number, full: boolean): void
{
    const { x, y, ahead } = viewBearing(position);
    if (!ahead || Math.abs(x) >= 1 || Math.abs(y) >= 1) {return;}
    const px = x * innerWidth / 2;
    const py = -y * innerHeight / 2 + Math.max(12 * s, focalLength() * span * 0.55 / Math.max(distance, 1));
    const { chevron, text } = pen.style().marks;
    const role = contactRole(kind);
    pen.line(path =>
    {
        path.moveTo(px - chevron.reach * s, py);
        path.lineTo(px, py + (chevron.reach - 1) * s);
        path.lineTo(px + chevron.reach * s, py);
    }, role, chevron.width * s);
    if (!full) {return;}
    const range = distanceReading(distance);
    pen.text(`${worded(pen.style(), kind)}  ${range.value} ${range.unit}`, px, py + 16 * s, text.rest * s, role);
}
