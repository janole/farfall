import type { Vector3 } from "three/webgpu";

import type { FollowState } from "./follow.ts";
import { stroke } from "./hud-pen.ts";
import { drawEdge, lineHeight, writeLines } from "./hud-target.ts";
import { distanceReading, signed, speedReading } from "./readings.ts";
import { focalLength, viewBearing } from "./renderer.ts";
import type { Route } from "./routes.ts";

// The locked contact on the HUD: a diamond of four ticks round it in the traffic colour with its
// lines underneath, or an arrow at the window's edge when it is out of view; the lines give its
// kind, what the lock is doing, its range, and in the full HUD the closing speed (positive when
// nearing) and the speed relative to it.

/** The locked contact as the HUD sees it; `position` is camera-relative. */
export interface LockView {
    route: Route;
    position: Vector3;
    distance: number;
    span: number;
    closing: number;
    relative: number;
    state: Exclude<FollowState, "none">;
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
    return [...lines, `CLS ${signed(closing)} ${closing.unit}`, `REL ${relative.value} ${relative.unit}`];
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

/** Draws the lock where the contact is seen; `bottom` is how far the edge arrow stays above the window's lower edge, in HUD units. */
export function drawLock(view: LockView, s: number, full: boolean, bottom: number): void
{
    const { x, y, ahead } = viewBearing(view.position);
    const [px, py] = [x * innerWidth / 2, -y * innerHeight / 2];
    const lines = lockLines(view, full);
    if (ahead && Math.abs(px) <= innerWidth / 2 - 48 * s && py >= -(innerHeight / 2 - 100 * s) && py <= innerHeight / 2 - bottom * s)
    {
        const half = Math.min(Math.max(focalLength() * view.span * 0.6 / Math.max(view.distance, 1), smallest * s), largest * s);
        drawDiamond(px, py, half, s);
        // Beside the mark between the tapes, clear of the ship below it; out past the tapes, under
        // the mark (over it near the bottom), so the lines never cross a tape.
        if (Math.abs(px) < middle * s)
        {
            writeLines(lines, px + half + 12 * s, py, "left", s, "hudTraffic");
            return;
        }
        const height = lines.length * lineHeight * s;
        const below = py + half + 10 * s + height < innerHeight / 2 - bottom * s;
        writeLines(lines, px, py + (below ? 1 : -1) * (half + 10 * s + height / 2), "center", s, "hudTraffic");
        return;
    }
    drawEdge(px, py, lines, s, bottom, "hudTraffic");
}
