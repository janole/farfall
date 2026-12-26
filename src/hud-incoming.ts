import type { Vector3 } from "three/webgpu";

import type { EdgeLimits } from "./hud-callouts.ts";
import { drawEdge, inReach, writeLines } from "./hud-callouts.ts";
import type { HudPen } from "./looks.ts";
import { worded } from "./looks.ts";
import { distanceReading } from "./readings.ts";
import { viewBearing } from "./renderer.ts";

// The warning of missiles coming for the ship: a triangle round each one in view with its distance,
// and an arrow at the window's edge towards the nearest one out of view.

/** A missile coming in; `position` is camera-relative. */
export interface IncomingView {
    position: Vector3;
    distance: number;
}

/** The triangle's size, in HUD units. */
const reach = 15;

function drawTriangle(pen: HudPen, x: number, y: number, s: number): void
{
    pen.line(path =>
    {
        path.moveTo(x, y - reach * s);
        path.lineTo(x + reach * 0.9 * s, y + reach * 0.6 * s);
        path.lineTo(x - reach * 0.9 * s, y + reach * 0.6 * s);
        path.closePath();
    }, "hudDanger", 2.4 * s);
}

/** Draws the warnings, the arrow kept within the limits. */
export function drawIncoming(pen: HudPen, missiles: readonly IncomingView[], s: number, edge: EdgeLimits): void
{
    let pointed = false;
    for (const { position, distance } of [...missiles].sort((a, b) => a.distance - b.distance))
    {
        const { x, y, ahead } = viewBearing(position);
        const [px, py] = [x * innerWidth / 2, -y * innerHeight / 2];
        const { value, unit } = distanceReading(distance);
        if (ahead && inReach(px, py, s, edge))
        {
            drawTriangle(pen, px, py, s);
            writeLines(pen, [`${value} ${unit}`], px, py + (reach + 14) * s, "center", s, "hudDanger");
        }
        else if (!pointed)
        {
            pointed = true;
            drawEdge(pen, px, py, [worded(pen.style(), "missile"), `${value} ${unit}`], s, edge, "hudDanger");
        }
    }
}
