import { heightAboveGround, referenceBody } from "./flight.ts";
import { cruiseTime } from "./speed.ts";
import type { Planet } from "./system.ts";
import { centreDistance, desert, groundHeight, planets } from "./system.ts";
import type { WorldVec } from "./world.ts";

// The navigation target: one of the planets, picked by cycling through them, with its distance and
// the time to arrive at full throttle. src/hud-target.ts shows where it is.

/** How high above the target's ground the time to arrive counts to, in metres. */
const arrival = 50;

let target: Planet = desert;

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
