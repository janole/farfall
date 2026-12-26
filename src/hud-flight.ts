import { Vector3 } from "three/webgpu";

import type { FlightSettings, Ship } from "./flight.ts";
import { airDensity, atmosphereTop, boostMeter, heightAboveGround, isLanded, referenceBody, shipTopSpeed } from "./flight.ts";
import { attitude, horizonShare, spaceShare } from "./readings.ts";
import { clouds } from "./sky.ts";
import type { Planet } from "./system.ts";
import { centreDistance, relative } from "./system.ts";
import type { TripReadings, Way } from "./trip.ts";

// What the flight instruments show, read once per frame from the ship's drawn pose and the body it
// flies over, so that the instruments themselves know neither.

/** The ship's flight as the instruments read it: metres, m/s and degrees. */
export interface FlightReadings extends TripReadings {
    /** The most speed the ship may have here. */
    limit: number;
    /** Above the sea or, without one, the body's mean ground. */
    altitude: number;
    /** Clockwise from north. */
    heading: number;
    /** How much the horizon and the heading still mean: 1 near the ground, 0 in space. */
    near: number;
    /** From -1, full astern, to 1. */
    throttle: number;
    /** Flight assist, the drive and whatever else is unusual, a line each. */
    states: readonly string[];
    /** The combat drive's boost, or null in the cruise drive. */
    boost: { charge: number; cooling: boolean; active: boolean } | null;
}

const up = new Vector3();
const forward = new Vector3();
const right = new Vector3();
const top = new Vector3();
const north = new Vector3();

/** Straight up from the reference body at the ship, the same vector each time. */
export function upAt(ship: Ship): Vector3
{
    const { x, y, z } = relative(referenceBody(), ship.position);
    return up.set(x, y, z).normalize();
}

/** What lies on the way up from a body's ground, which itself is at a height above the radius. */
function wayAbove({ radius, terrain, air, atmosphere }: Planet, ground: number): Way | null
{
    if (terrain.kind === "gas") {return null;}
    const cloudsAt = clouds ? clouds.floor - ground : 0;
    return {
        space: spaceShare * radius,
        air: air > 0 ? atmosphereTop : null,
        clouds: atmosphere?.clouds && cloudsAt > 0 ? cloudsAt : null,
    };
}

function stateLines(settings: FlightSettings): string[]
{
    const lines = [settings.mode === "assisted" ? "FA ON" : "FA OFF", settings.drive === "combat" ? "COMBAT" : "CRUISE"];
    if (isLanded()) {lines.push("LANDED");}
    if (!settings.gravity) {lines.push("GRAVITY OFF");}
    if (!settings.air) {lines.push("DRAG OFF");}
    return lines;
}

/** Reads the ship's flight. */
export function readFlight(ship: Ship, throttle: number, settings: FlightSettings): FlightReadings
{
    const body = referenceBody();
    const height = heightAboveGround(ship.position);
    const aboveRadius = centreDistance(body, ship.position) - body.radius;
    const speed = ship.velocity.length();
    upAt(ship);
    forward.set(0, 0, -1).applyQuaternion(ship.orientation);
    right.set(1, 0, 0).applyQuaternion(ship.orientation);
    top.set(0, 1, 0).applyQuaternion(ship.orientation);
    return {
        speed,
        limit: shipTopSpeed(ship.position, settings),
        climb: ship.velocity.dot(up),
        altitude: aboveRadius - (body.terrain.seaLevel ?? 0),
        height,
        heading: attitude(forward, right, top, up, north.set(...body.terrain.axis)).heading * 180 / Math.PI,
        near: horizonShare(height / body.radius),
        throttle,
        body: body.name,
        way: wayAbove(body, aboveRadius - height),
        pressure: airDensity(height) * speed * speed,
        landed: isLanded(),
        states: stateLines(settings),
        boost: settings.drive === "combat" ? boostMeter() : null,
    };
}
