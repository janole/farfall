import { Vector3 } from "three/webgpu";

import type { Ship } from "./flight.ts";
import type { EdgeLimits, Rect } from "./hud-callouts.ts";
import { drawBrackets, drawEdge, inReach, linesRect, outOfTheWay, writeLines } from "./hud-callouts.ts";
import type { HudPen } from "./looks.ts";
import { worded } from "./looks.ts";
import { toScene } from "./origin.ts";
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
const scenePosition = new Vector3();

function targetLines(pen: HudPen, pose: Ship, brief: boolean): string[]
{
    const target = targetBody();
    const { distance, eta } = targetRange(pose.position);
    const far = distanceReading(distance);
    const lines = [worded(pen.style(), target.name), `${far.value} ${far.unit}`];
    if (brief) {return lines;}
    const closing = speedReading(closingSpeed(pose.position, pose.velocity, target.position));
    return [...lines, `CLS ${signed(closing)} ${closing.unit}`, `ETA ${clockTime(eta)}`];
}

function drawBox(pen: HudPen, x: number, y: number, half: number, lines: string[], s: number, edge: EdgeLimits): void
{
    drawBrackets(pen, x, y, half, s);
    const side = x + half + 190 * s > innerWidth / 2 ? -1 : 1;
    const start = x + side * (half + 12 * s);
    const align = side > 0 ? "left" : "right";
    writeLines(pen, lines, start, y + outOfTheWay(linesRect(pen, lines, start, y, s, align), edge, s), align, s);
}

/** Draws the target where it is seen from the camera, its edge arrow within the limits; returns the room that takes at the edge, or null when it is in view. */
export function drawTarget(pen: HudPen, pose: Ship, s: number, brief: boolean, edge: EdgeLimits): Rect | null
{
    const target = targetBody();
    const { x, y, ahead } = viewBearing(toScene(target.position, scenePosition));
    const [px, py] = [x * innerWidth / 2, -y * innerHeight / 2];
    const lines = targetLines(pen, pose, brief);
    if (ahead && inReach(px, py, s, edge))
    {
        const distance = centreDistance(target, pose.position);
        const disc = focalLength() * target.radius / Math.sqrt(Math.max(distance * distance - target.radius * target.radius, 1));
        drawBox(pen, px, py, Math.min(Math.max(disc * 1.1, smallestBox * s), largestBox * s), lines, s, edge);
        return null;
    }
    return drawEdge(pen, px, py, lines, s, edge, "hudTarget");
}
