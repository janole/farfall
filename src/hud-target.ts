import { Vector3 } from "three/webgpu";

import type { Ship } from "./flight.ts";
import { fill, stroke, turned, write } from "./hud-pen.ts";
import { toScene } from "./origin.ts";
import type { Role } from "./palette.ts";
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
export const lineHeight = 17;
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
export function writeLines(lines: string[], x: number, y: number, align: CanvasTextAlign, s: number, role: Role = "hudTarget"): void
{
    lines.forEach((line, i) =>
    {
        write(line, x, y + (i - (lines.length - 1) / 2) * lineHeight * s, { role, size: (i === 0 ? 15 : 13) * s, align });
    });
}

function drawBox(x: number, y: number, half: number, lines: string[], s: number): void
{
    const corner = half * 0.45;
    stroke(path =>
    {
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
        {
            path.moveTo(x + sx * half, y + sy * (half - corner));
            path.lineTo(x + sx * half, y + sy * half);
            path.lineTo(x + sx * (half - corner), y + sy * half);
        }
    }, { role: "hudTarget", size: 1.8 * s });
    const side = x + half + 190 * s > innerWidth / 2 ? -1 : 1;
    writeLines(lines, x + side * (half + 12 * s), y, side > 0 ? "left" : "right", s);
}

function drawArrow(x: number, y: number, angle: number, lines: string[], s: number, role: Role): void
{
    turned(x, y, angle, () =>
    {
        fill(path =>
        {
            path.moveTo(14 * s, 0);
            path.lineTo(-9 * s, 11 * s);
            path.lineTo(-3 * s, 0);
            path.lineTo(-9 * s, -11 * s);
            path.closePath();
        }, { role });
    });
    // On the side away from the edge, so it stays on screen.
    const [across, down] = [Math.cos(angle), Math.sin(angle)];
    const align = across > 0.4 ? "right" : across < -0.4 ? "left" : "center";
    writeLines(lines, x - across * 22 * s, y - down * (18 * s + lines.length / 2 * lineHeight * s), align, s, role);
}

/** Where edge arrows may go: how far above the window's lower edge they stay, and a lower left corner they keep out of, in HUD units. */
export interface EdgeLimits {
    bottom: number;
    corner: { right: number; top: number } | null;
}

/** Draws the target where it is seen from the camera, its edge arrow within the limits. */
export function drawTarget(pose: Ship, s: number, brief: boolean, edge: EdgeLimits): void
{
    const { bottom } = edge;
    const target = targetBody();
    const { x, y, ahead } = viewBearing(toScene(target.position, scenePosition));
    const [px, py] = [x * innerWidth / 2, -y * innerHeight / 2];
    const reachX = innerWidth / 2 - 48 * s;
    const top = innerHeight / 2 - 100 * s;
    const low = innerHeight / 2 - bottom * s;
    const lines = targetLines(pose, brief);
    if (ahead && Math.abs(px) <= reachX && py >= -top && py <= low)
    {
        const distance = centreDistance(target, pose.position);
        const disc = focalLength() * target.radius / Math.sqrt(Math.max(distance * distance - target.radius * target.radius, 1));
        drawBox(px, py, Math.min(Math.max(disc * 1.1, smallestBox * s), largestBox * s), lines, s);
        return;
    }
    drawEdge(px, py, lines, s, edge, "hudTarget");
}

/** Draws an arrow at the window's edge towards a point seen at px, py from the centre (behind the camera included), with lines next to it. */
export function drawEdge(px: number, py: number, lines: string[], s: number, { bottom, corner }: EdgeLimits, role: Role): void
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
    drawArrow(x, y, Math.atan2(dy, dx), lines, s, role);
}
