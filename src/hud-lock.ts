import type { Vector3 } from "three/webgpu";

import type { Vitals } from "./combat/damage.ts";
import type { FollowState } from "./follow.ts";
import type { EdgeLimits } from "./hud-callouts.ts";
import { contactRole, drawEdge, inReach, writeBeside } from "./hud-callouts.ts";
import type { HudPen, Look } from "./looks.ts";
import { worded } from "./looks.ts";
import type { HudRole } from "./palette.ts";
import { distanceReading, signed, speedReading } from "./readings.ts";
import { focalLength, viewBearing } from "./renderer.ts";
import type { Route } from "./routes.ts";

// The locked contact on the HUD: a diamond of four ticks round it in the contact's colour with its
// lines underneath, or an arrow at the window's edge when it is out of view; the lines give its
// kind, what the lock is doing, its range, and in the full HUD the closing speed (positive when
// nearing) and the speed relative to it. With the combat HUD, shield and hull bars sit over the
// diamond and the full HUD adds them to the lines. A ring closes round it as the missiles lock on.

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
    /** How far the missiles' seeker has locked on, from 0 to 1. */
    seeker: number;
}

const labels = { lock: "Locked", approach: "Approach", follow: "Follow", formation: "Formation" } as const;
/** The diamond's smallest and largest half size, in HUD units. */
const smallest = 16;
const largest = 120;

function lockLines(view: LockView, full: boolean, look: Look): string[]
{
    const range = distanceReading(view.distance);
    const lines = [`${worded(look, view.route.kind)} · ${worded(look, labels[view.state])}`, `${range.value} ${range.unit}`];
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
function drawBars(pen: HudPen, { shield, hull }: Vitals, x: number, top: number, s: number, own: HudRole): void
{
    const rows: [number, HudRole][] = shield === null ? [[hull, own]] : [[shield, "hudShield"], [hull, own]];
    const left = x - bar.width / 2 * s;
    rows.forEach(([share, role], i) =>
    {
        const y = top - (bar.above + (rows.length - i) * bar.height + (rows.length - 1 - i) * bar.gap) * s;
        const level = Math.max(0, Math.min(1, share));
        const shown: HudRole = role === own && level < 0.25 ? "hudDanger" : role;
        pen.fill(path => { path.rect(left, y, bar.width * s, bar.height * s); }, "hudEdge", 0.45);
        if (level > 0) {pen.fill(path => { path.rect(left, y, bar.width * level * s, bar.height * s); }, shown, 0.9);}
        pen.line(path => { path.rect(left, y, bar.width * s, bar.height * s); }, role, 1 * s, { alpha: 0.5 });
    });
}

function drawDiamond(pen: HudPen, x: number, y: number, half: number, s: number, role: HudRole): void
{
    const tick = Math.max(6 * s, half * 0.35);
    pen.line(path =>
    {
        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const)
        {
            const [tx, ty] = [x + dx * half, y + dy * half];
            // Two short strokes from each point back along the diamond's edges.
            path.moveTo(tx - dy * tick * 0.7 - dx * tick * 0.7, ty + dx * tick * 0.7 - dy * tick * 0.7);
            path.lineTo(tx, ty);
            path.lineTo(tx + dy * tick * 0.7 - dx * tick * 0.7, ty - dx * tick * 0.7 - dy * tick * 0.7);
        }
    }, role, pen.style().marks.lockWidth * s);
}

/** How far outside the diamond the seeker's ring is, in HUD units. */
const ringRoom = 9;

// The missiles' seeker: a ring that closes round the diamond and turns bright once a missile may leave.
function drawSeeker(pen: HudPen, x: number, y: number, half: number, share: number, s: number): void
{
    const locked = share >= 1;
    const start = -Math.PI / 2;
    pen.line(path => { path.arc(x, y, half + ringRoom * s, start, start + 2 * Math.PI * Math.min(share, 1)); }, locked ? "hudBright" : "hudInk", (locked ? 2.6 : 1.6) * s);
}

/** Draws the lock where the contact is seen, its lines kept off the nose mark at `sight` and its edge arrow within the limits. */
export function drawLock(pen: HudPen, view: LockView, s: number, full: boolean, edge: EdgeLimits, sight: { x: number; y: number } | null): void
{
    const { x, y, ahead } = viewBearing(view.position);
    const [px, py] = [x * innerWidth / 2, -y * innerHeight / 2];
    const lines = lockLines(view, full, pen.style());
    const role = contactRole(view.route.kind);
    if (ahead && inReach(px, py, s, edge))
    {
        const half = Math.min(Math.max(focalLength() * view.span * 0.6 / Math.max(view.distance, 1), smallest * s), largest * s);
        drawDiamond(pen, px, py, half, s, role);
        const room = view.seeker > 0 ? half + ringRoom * s : half;
        if (view.seeker > 0) {drawSeeker(pen, px, py, half, view.seeker, s);}
        if (view.vitals) {drawBars(pen, view.vitals, px, py - room, s, role);}
        writeBeside(pen, lines, px, py, room, s, edge, sight, role);
        return;
    }
    drawEdge(pen, px, py, lines, s, edge, role);
}
