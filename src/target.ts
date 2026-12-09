import { Vector3 } from "three/webgpu";

import { heightAboveGround, referenceBody } from "./flight.ts";
import { toScene } from "./origin.ts";
import { viewBearing } from "./renderer.ts";
import { cruiseTime } from "./speed.ts";
import type { Planet } from "./system.ts";
import { centreDistance, desert, groundHeight, planets } from "./system.ts";
import type { WorldVec } from "./world.ts";

// The navigation target: one of the planets, picked by cycling through them. The HUD shows its
// distance and the time to arrive at full throttle, and a marker on the page shows where it is: a
// diamond over its centre when it is in view, an arrow at the screen's edge pointing the way to turn
// when it is not, also when it is behind.

/** How high above the target's ground the time to arrive counts to, in metres. */
const arrival = 50;
/** How far the edge arrow stays inside the window, in CSS pixels, sideways and up or down (clear of the status line). */
const edgeInset = { x: 48, y: 80 };
/** The gap between the marker and its label, in CSS pixels. */
const labelGap = 14;

let target: Planet = desert;

const marker = document.querySelector<HTMLElement>("#marker");
const label = marker?.querySelector<HTMLElement>(".marker-label");
const scenePosition = new Vector3();

/** The planet the ship is navigating to. */
export function targetBody(): Planet
{
    return target;
}

/** Makes the next planet the target, wrapping round after the last. */
export function cycleTarget(): void
{
    target = planets[(target.index + 1) % planets.length] ?? target;
}

/** Makes the planet with a name the target. */
export function setTarget(name: string): void
{
    const body = planets.find(planet => planet.name === name);
    if (!body) {throw new Error(`No planet named ${name}.`);}
    target = body;
}

/** How far the target's ground is from a world position, in metres, and the time to arrive above it at full throttle, in seconds. */
export function targetRange(position: WorldVec): { distance: number; eta: number }
{
    const distance = centreDistance(target, position) - target.radius - groundHeight(target, position);
    const leaving = referenceBody() === target ? Infinity : heightAboveGround(position);
    return { distance, eta: cruiseTime(leaving, distance, arrival) };
}

/** Moves the marker to where the target is seen from the camera; call once per frame after the camera is placed. */
export function placeMarker(text: string): void
{
    if (!marker || !label) {return;}
    const { x, y, ahead } = viewBearing(toScene(target.position, scenePosition));
    const halfWidth = innerWidth / 2;
    const halfHeight = innerHeight / 2;
    const px = x * halfWidth;
    const py = -y * halfHeight;
    const reachX = halfWidth - edgeInset.x;
    const reachY = halfHeight - edgeInset.y;
    const inView = ahead && Math.abs(px) <= reachX && Math.abs(py) <= reachY;
    let left = halfWidth + px;
    let top = halfHeight + py;
    let angle = 0;
    if (!inView)
    {
        // Straight behind has no direction on the screen; point down, the way a pitch-up turn goes.
        const [dx, dy] = Math.hypot(px, py) > 1e-6 ? [px, py] : [0, 1];
        const scale = Math.min(reachX / Math.abs(dx), reachY / Math.abs(dy));
        left = halfWidth + dx * scale;
        top = halfHeight + dy * scale;
        angle = Math.atan2(dy, dx);
    }
    marker.hidden = false;
    marker.classList.toggle("edge", !inView);
    marker.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
    marker.style.setProperty("--angle", `${angle.toFixed(3)}rad`);
    label.textContent = text;
    // Below the diamond in view; at the edge, on the side away from it, so it stays on screen.
    const halfLabel = { x: label.offsetWidth / 2, y: label.offsetHeight / 2 };
    const [lx, ly] = inView
        ? [0, labelGap + halfLabel.y]
        : [-Math.cos(angle) * (labelGap + halfLabel.x), -Math.sin(angle) * (labelGap + halfLabel.y)];
    label.style.transform = `translate(${(lx - halfLabel.x).toFixed(1)}px, ${(ly - halfLabel.y).toFixed(1)}px)`;
}
