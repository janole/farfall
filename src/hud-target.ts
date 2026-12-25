import { Vector3 } from "three/webgpu";

import type { Ship } from "./flight.ts";
import type { HudPen } from "./looks.ts";
import { toScene } from "./origin.ts";
import type { HudRole } from "./palette.ts";
import { clockTime, closingSpeed, distanceReading, signed, speedReading } from "./readings.ts";
import { focalLength, viewBearing } from "./renderer.ts";
import { centreDistance } from "./system.ts";
import { targetBody, targetRange } from "./target.ts";

// The target on the HUD: corner brackets round the planet when it is in view, or an arrow at the
// window's edge pointing the way to turn when it is not, also when it is behind; next to either its
// name, distance, closing speed and the time to arrive at full throttle.

/** The smallest and largest half width of the brackets, in HUD units. */
const smallestBox = 15;
const largestBox = 150;
/** The spacing of a mark's lines, in HUD units. */
const lineHeight = 17;
/** The space kept free round the nose mark, half its width and height in HUD units, and a text's width per letter of its height. */
const sightClear = { x: 60, y: 45 };
export const letterWidth = 0.62;
/** Marks nearer the middle than this have their lines beside them, in HUD units. */
const middle = 200;
const scenePosition = new Vector3();

function targetLines(pose: Ship, brief: boolean): string[]
{
    const target = targetBody();
    const { distance, eta } = targetRange(pose.position);
    const far = distanceReading(distance);
    const lines = [target.name.toUpperCase(), `${far.value} ${far.unit}`];
    if (brief) {return lines;}
    const closing = speedReading(closingSpeed(pose.position, pose.velocity, target.position));
    return [...lines, `CLS ${signed(closing)} ${closing.unit}`, `ETA ${clockTime(eta)}`];
}

/** Writes a mark's lines, the first larger, centred on a height. */
function writeLines(pen: HudPen, lines: string[], x: number, y: number, align: CanvasTextAlign, s: number, role: HudRole = "hudTarget"): void
{
    lines.forEach((line, i) =>
    {
        pen.text(line, x, y + (i - (lines.length - 1) / 2) * lineHeight * s, (i === 0 ? 15 : 13) * s, role, { align });
    });
}

/** A part of the HUD that is taken, in CSS pixels from the window's centre. */
export interface Rect {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

/** Whether two parts of the HUD cover each other. */
export function overlap(a: Rect, b: Rect): boolean
{
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** Whether a mark at px, py from the centre is far enough inside the window to be drawn there rather than as an edge arrow. */
export function inReach(px: number, py: number, s: number, { bottom }: EdgeLimits): boolean
{
    return Math.abs(px) <= innerWidth / 2 - 48 * s && py >= -(innerHeight / 2 - 100 * s) && py <= innerHeight / 2 - bottom * s;
}

function linesRect(lines: string[], left: number, y: number, s: number): Rect
{
    const [width, height] = [Math.max(...lines.map(line => line.length)) * 15 * letterWidth * s, lines.length * lineHeight * s];
    return { left, right: left + width, top: y - height / 2, bottom: y + height / 2 };
}

// How far down lines have to go to stay below the arc of a trip.
function belowArc(rect: Rect, { arc }: EdgeLimits, s: number): number
{
    return arc && overlap(rect, arc) ? arc.bottom + 6 * s - rect.top : 0;
}

// The height to centre the lines beside the mark on, moved above the nose mark (below when that
// leaves the window) when they would cover it, so the aim stays clear.
function clearOfSight(lines: string[], left: number, y: number, sight: { x: number; y: number } | null, s: number): number
{
    if (!sight) {return y;}
    const [clearX, clearY] = [sightClear.x * s, sightClear.y * s];
    if (!overlap(linesRect(lines, left, y, s), { left: sight.x - clearX, right: sight.x + clearX, top: sight.y - clearY, bottom: sight.y + clearY })) {return y;}
    const height = lines.length * lineHeight * s;
    const above = sight.y - clearY - height / 2;
    return above - height / 2 > -innerHeight / 2 + 100 * s ? above : sight.y + clearY + height / 2;
}

/**
 * Writes a mark's lines and returns the part of the HUD they take: beside the mark between the
 * tapes, clear of the ship below it and of the nose mark at `sight`; out past the tapes, under the
 * mark (over it near the bottom), so the lines never cross a tape.
 */
export function writeBeside(pen: HudPen, lines: string[], px: number, py: number, half: number, s: number, edge: EdgeLimits, sight: { x: number; y: number } | null, role: HudRole): Rect
{
    if (Math.abs(px) < middle * s)
    {
        const left = px + half + 12 * s;
        const beside = clearOfSight(lines, left, py, sight, s);
        const y = beside + belowArc(linesRect(lines, left, beside, s), edge, s);
        writeLines(pen, lines, left, y, "left", s, role);
        return linesRect(lines, left, y, s);
    }
    const height = lines.length * lineHeight * s;
    const below = py + half + 10 * s + height < innerHeight / 2 - edge.bottom * s;
    const y = py + (below ? 1 : -1) * (half + 10 * s + height / 2);
    writeLines(pen, lines, px, y, "center", s, role);
    const { left, right, ...rows } = linesRect(lines, px, y, s);
    return { left: left - (right - left) / 2, right: right - (right - left) / 2, ...rows };
}

/** Draws corner brackets in the target's colour. */
export function drawBrackets(pen: HudPen, x: number, y: number, half: number, s: number): void
{
    const corner = half * 0.45;
    pen.line(path =>
    {
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
        {
            path.moveTo(x + sx * half, y + sy * (half - corner));
            path.lineTo(x + sx * half, y + sy * half);
            path.lineTo(x + sx * (half - corner), y + sy * half);
        }
    }, "hudTarget", 1.8 * s);
}

function drawBox(pen: HudPen, x: number, y: number, half: number, lines: string[], s: number, edge: EdgeLimits): void
{
    drawBrackets(pen, x, y, half, s);
    const side = x + half + 190 * s > innerWidth / 2 ? -1 : 1;
    const start = x + side * (half + 12 * s);
    const { left, right, ...rows } = linesRect(lines, start, y, s);
    const rect = side > 0 ? { left, right, ...rows } : { left: 2 * left - right, right: left, ...rows };
    writeLines(pen, lines, start, y + belowArc(rect, edge, s), side > 0 ? "left" : "right", s);
}

function drawArrow(pen: HudPen, x: number, y: number, angle: number, lines: string[], s: number, role: HudRole): void
{
    pen.turned(x, y, angle, () =>
    {
        pen.fill(path =>
        {
            path.moveTo(14 * s, 0);
            path.lineTo(-9 * s, 11 * s);
            path.lineTo(-3 * s, 0);
            path.lineTo(-9 * s, -11 * s);
            path.closePath();
        }, role);
    });
    // On the side away from the edge, so it stays on screen.
    const [across, down] = [Math.cos(angle), Math.sin(angle)];
    const align = across > 0.4 ? "right" : across < -0.4 ? "left" : "center";
    writeLines(pen, lines, x - across * 22 * s, y - down * (18 * s + lines.length / 2 * lineHeight * s), align, s, role);
}

/** Where names and edge arrows may go: how far above the window's lower edge arrows stay and a lower left corner they keep out of, in HUD units, and the box of a trip's arc, which both stay below, in CSS pixels from the window's centre. */
export interface EdgeLimits {
    bottom: number;
    corner: { right: number; top: number } | null;
    arc: Rect | null;
}

/** Draws the target where it is seen from the camera, its edge arrow within the limits. */
export function drawTarget(pen: HudPen, pose: Ship, s: number, brief: boolean, edge: EdgeLimits): void
{
    const target = targetBody();
    const { x, y, ahead } = viewBearing(toScene(target.position, scenePosition));
    const [px, py] = [x * innerWidth / 2, -y * innerHeight / 2];
    const lines = targetLines(pose, brief);
    if (ahead && inReach(px, py, s, edge))
    {
        const distance = centreDistance(target, pose.position);
        const disc = focalLength() * target.radius / Math.sqrt(Math.max(distance * distance - target.radius * target.radius, 1));
        drawBox(pen, px, py, Math.min(Math.max(disc * 1.1, smallestBox * s), largestBox * s), lines, s, edge);
        return;
    }
    drawEdge(pen, px, py, lines, s, edge, "hudTarget");
}

/** Draws an arrow at the window's edge towards a point seen at px, py from the centre (behind the camera included), with lines next to it. */
export function drawEdge(pen: HudPen, px: number, py: number, lines: string[], s: number, { bottom, corner, arc }: EdgeLimits, role: HudRole): void
{
    const reachX = innerWidth / 2 - 48 * s;
    const top = innerHeight / 2 - 100 * s;
    const low = innerHeight / 2 - bottom * s;
    // Straight behind has no direction on the screen; point down, the way a pitch-up turn goes.
    const [dx, dy] = Math.hypot(px, py) > 1e-6 ? [px, py] : [0, 1];
    const scale = Math.min(reachX / Math.abs(dx), (dy < 0 ? top : low) / Math.abs(dy));
    let [x, y] = [dx * scale, dy * scale];
    // Out of the corner along the edge it was on: right along the bottom, up the left side.
    if (corner && x < -innerWidth / 2 + corner.right * s && y > innerHeight / 2 - corner.top * s)
    {
        if (y >= low - 1) {x = -innerWidth / 2 + corner.right * s;}
        else {y = innerHeight / 2 - corner.top * s;}
    }
    if (arc && x > arc.left && x < arc.right && y < arc.bottom) {y = arc.bottom + 16 * s;}
    drawArrow(pen, x, y, Math.atan2(dy, dx), lines, s, role);
}
