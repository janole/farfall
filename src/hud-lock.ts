import type { Vector3 } from "three/webgpu";

import type { FollowState } from "./follow.ts";
import { fill, stroke } from "./hud-pen.ts";
import type { EdgeLimits } from "./hud-target.ts";
import { drawEdge, lineHeight, writeLines } from "./hud-target.ts";
import type { Role } from "./palette.ts";
import { distanceReading, signed, speedReading } from "./readings.ts";
import { focalLength, viewBearing } from "./renderer.ts";
import type { Route } from "./routes.ts";
import type { Vitals } from "./vitals.ts";

// The locked contact on the HUD: a diamond of four ticks round it in the traffic colour with its
// lines underneath, or an arrow at the window's edge when it is out of view; the lines give its
// kind, what the lock is doing, its range, and in the full HUD the closing speed (positive when
// nearing) and the speed relative to it. With the combat HUD, shield and hull bars sit over the
// diamond and the full HUD adds them to the lines.

/** The locked contact as the HUD sees it; `position` is camera-relative. */
export interface LockView {
    route: Route;
    position: Vector3;
    distance: number;
    span: number;
    closing: number;
    relative: number;
    state: Exclude<FollowState, "none">;
    /** Where it is from the ship, and its velocity relative to the ship, for the lead. */
    offset: Vector3;
    velocity: Vector3;
    /** Its shields and hull, when the combat HUD shows them. */
    vitals: Vitals | null;
}

const labels = { lock: "LOCKED", approach: "APPROACH", follow: "FOLLOW", formation: "FORMATION" } as const;
/** The diamond's smallest and largest half size, in HUD units. */
const smallest = 16;
const largest = 120;
/** Marks nearer the middle than this have their lines beside them, in HUD units. */
const middle = 200;

function lockLines(view: LockView, full: boolean): string[]
{
    const range = distanceReading(view.distance);
    const lines = [`${view.route.kind.toUpperCase()} · ${labels[view.state]}`, `${range.value} ${range.unit}`];
    if (!full) {return lines;}
    const closing = speedReading(view.closing);
    const relative = speedReading(view.relative);
    const status = [`CLS ${signed(closing)} ${closing.unit}`, `REL ${relative.value} ${relative.unit}`];
    if (view.vitals) {status.push(vitalsLine(view.vitals));}
    return [...lines, ...status];
}

function percent(share: number): string
{
    return `${String(Math.round(share * 100))}%`;
}

function vitalsLine({ shield, hull }: Vitals): string
{
    return shield === null ? `HULL ${percent(hull)}` : `SHD ${percent(shield)} HULL ${percent(hull)}`;
}

/** The target bars' size and gap, and how far they sit above the diamond, in HUD units. */
const bar = { width: 88, height: 7, gap: 3, above: 12 };

// Shield over hull, centred over the diamond; a hull without shields gets only its own bar.
function drawBars({ shield, hull }: Vitals, x: number, top: number, s: number): void
{
    const rows: [number, Role][] = shield === null ? [[hull, "hudTraffic"]] : [[shield, "hudShield"], [hull, "hudTraffic"]];
    const left = x - bar.width / 2 * s;
    rows.forEach(([share, role], i) =>
    {
        const y = top - (bar.above + (rows.length - i) * bar.height + (rows.length - 1 - i) * bar.gap) * s;
        const level = Math.max(0, Math.min(1, share));
        const shown: Role = role === "hudTraffic" && level < 0.25 ? "hudDanger" : role;
        fill(path => { path.rect(left, y, bar.width * s, bar.height * s); }, { role: "hudEdge", alpha: 0.45 });
        if (level > 0) {fill(path => { path.rect(left, y, bar.width * level * s, bar.height * s); }, { role: shown, alpha: 0.9 });}
        stroke(path => { path.rect(left, y, bar.width * s, bar.height * s); }, { role, alpha: 0.5, size: 1 * s });
    });
}

function drawDiamond(x: number, y: number, half: number, s: number): void
{
    const tick = Math.max(6 * s, half * 0.35);
    stroke(path =>
    {
        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const)
        {
            const [tx, ty] = [x + dx * half, y + dy * half];
            // Two short strokes from each point back along the diamond's edges.
            path.moveTo(tx - dy * tick * 0.7 - dx * tick * 0.7, ty + dx * tick * 0.7 - dy * tick * 0.7);
            path.lineTo(tx, ty);
            path.lineTo(tx + dy * tick * 0.7 - dx * tick * 0.7, ty - dx * tick * 0.7 - dy * tick * 0.7);
        }
    }, { role: "hudTraffic", size: 2 * s });
}

/** The space kept free round the nose mark, half its width and height in HUD units, and a text's width per letter of its height. */
const sightClear = { x: 60, y: 45 };
const letterWidth = 0.62;

// The height to centre the lines beside the mark on, moved above the nose mark (below when that
// leaves the window) when they would cover it, so the aim stays clear.
function clearOfSight(lines: string[], left: number, y: number, sight: { x: number; y: number } | null, s: number): number
{
    if (!sight) {return y;}
    const height = lines.length * lineHeight * s;
    const width = Math.max(...lines.map(line => line.length)) * 15 * letterWidth * s;
    const overlaps = left < sight.x + sightClear.x * s && left + width > sight.x - sightClear.x * s
        && y - height / 2 < sight.y + sightClear.y * s && y + height / 2 > sight.y - sightClear.y * s;
    if (!overlaps) {return y;}
    const above = sight.y - sightClear.y * s - height / 2;
    return above - height / 2 > -innerHeight / 2 + 100 * s ? above : sight.y + sightClear.y * s + height / 2;
}

/** Draws the lock where the contact is seen, its lines kept off the nose mark at `sight` and its edge arrow within the limits. */
export function drawLock(view: LockView, s: number, full: boolean, edge: EdgeLimits, sight: { x: number; y: number } | null): void
{
    const { bottom } = edge;
    const { x, y, ahead } = viewBearing(view.position);
    const [px, py] = [x * innerWidth / 2, -y * innerHeight / 2];
    const lines = lockLines(view, full);
    if (ahead && Math.abs(px) <= innerWidth / 2 - 48 * s && py >= -(innerHeight / 2 - 100 * s) && py <= innerHeight / 2 - bottom * s)
    {
        const half = Math.min(Math.max(focalLength() * view.span * 0.6 / Math.max(view.distance, 1), smallest * s), largest * s);
        drawDiamond(px, py, half, s);
        if (view.vitals) {drawBars(view.vitals, px, py - half, s);}
        // Beside the mark between the tapes, clear of the ship below it; out past the tapes, under
        // the mark (over it near the bottom), so the lines never cross a tape.
        if (Math.abs(px) < middle * s)
        {
            writeLines(lines, px + half + 12 * s, clearOfSight(lines, px + half + 12 * s, py, sight, s), "left", s, "hudTraffic");
            return;
        }
        const height = lines.length * lineHeight * s;
        const below = py + half + 10 * s + height < innerHeight / 2 - bottom * s;
        writeLines(lines, px, py + (below ? 1 : -1) * (half + 10 * s + height / 2), "center", s, "hudTraffic");
        return;
    }
    drawEdge(px, py, lines, s, edge, "hudTraffic");
}
