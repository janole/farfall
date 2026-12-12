import { Vector3 } from "three/webgpu";

import type { Planet } from "./system.ts";
import { desert, home, moon } from "./system.ts";

// Circles and narrow return loops share one clock. A route has no state to catch up
// when it comes back into range.
const turn = Math.PI * 2;
const north = new Vector3(0, 1, 0);

/** The two axes include their radii in metres. */
export interface Route {
    kind: "Satellite" | "Relay" | "Freighter" | "Aircraft";
    centre: Vector3;
    a: Vector3;
    b: Vector3;
    phase: number;
    rate: number;
    range: number;
}

function orbit(height: number, bearing: number, phase: number, relay: boolean): Route
{
    const radius = home.radius + height;
    return {
        kind: relay ? "Relay" : "Satellite",
        centre: new Vector3().copy(home.position),
        a: north.clone().multiplyScalar(radius),
        b: new Vector3(Math.cos(bearing), 0, Math.sin(bearing)).multiplyScalar(radius),
        phase,
        rate: Math.sqrt(home.gravity * home.radius ** 2 / radius ** 3),
        range: relay ? 250_000 : 100_000,
    };
}

function circuit(radius: number, height: number, phase: number): Route
{
    return {
        kind: "Aircraft",
        centre: new Vector3().copy(home.position).addScaledVector(north, Math.sqrt((home.radius + height) ** 2 - radius ** 2)),
        a: new Vector3(radius, 0, 0),
        b: new Vector3(0, 0, radius),
        phase,
        rate: (105 + 5 * phase) / radius,
        range: 12_000,
    };
}

// Turn back above each atmosphere, passing on opposite sides of the direct line.
function freight(destination: Planet, phase: number): Route
{
    const axis = new Vector3().subVectors(destination.position, home.position);
    const length = axis.length() - home.radius - destination.radius - 400_000;
    axis.normalize();
    return {
        kind: "Freighter",
        centre: new Vector3().copy(home.position).addScaledVector(axis, home.radius + 200_000 + length / 2),
        a: axis.clone().multiplyScalar(length / 2),
        b: axis.cross(north).normalize().multiplyScalar(15_000),
        phase,
        rate: turn / (destination === moon ? 240 : 480),
        range: 1_000_000,
    };
}

/** Home's seeded timetable, including passes near both the start and the low orbit jump. */
export function trafficRoutes(): Route[]
{
    const seed = (i: number): number => (home.terrain.perm[i] ?? 0) / 256;
    const routes = [
        orbit(1_965_000, turn * seed(0), -0.006 * seed(1), false),
        orbit(100_000, turn * seed(2), -0.06 * seed(3), true),
        circuit(1400, 1850, turn * seed(4)),
        circuit(3200, 2100, turn * seed(5)),
        circuit(7500, 2900, turn * seed(6)),
    ];
    for (let i = 0; i < 10; i++)
    {
        routes.push(orbit(80_000 + 180_000 * seed(10 + i), turn * seed(20 + i), turn * seed(30 + i), i % 4 === 0));
    }
    for (const destination of [moon, desert])
    {
        const offset = seed(40 + destination.index);
        for (let i = 0; i < 3; i++) {routes.push(freight(destination, turn * (i + offset) / 3));}
    }
    return routes;
}

/** Samples a world position at a scene time, optionally also the direction of travel. */
export function sampleRoute(route: Route, seconds: number, position: Vector3, heading?: Vector3): void
{
    const angle = route.phase + route.rate * seconds;
    const x = Math.cos(angle);
    const y = Math.sin(angle);
    position.copy(route.centre).addScaledVector(route.a, x).addScaledVector(route.b, y);
    heading?.copy(route.b).multiplyScalar(x).addScaledVector(route.a, -y).normalize();
}
