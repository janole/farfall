import { Vector3 } from "three/webgpu";

import { features } from "./features.ts";
import type { FighterKind, Route } from "./routes.ts";
import { openRoute, trafficRoutes } from "./routes.ts";

// Everything that can fly about: Home's timetable, the practice drone, whose course is set when it
// is sent out (src/combat/drone.ts), and places for fighters (src/opponents/) and shuttles
// (src/shuttles.ts), which are taken up near the player and set free again. A contact on the
// timetable that has been destroyed is missing for a while, then its route is flown again. No
// drawing, so it runs in Node.

/** How long a destroyed contact is missing, in seconds. */
export const missingTime = 180;

const timetable = trafficRoutes();

/** The practice drone's course, out of use until it is sent out. */
export const droneRoute: Route = {
    id: timetable.length, kind: "Drone", centre: new Vector3(), a: new Vector3(0, 0, 1), b: new Vector3(1, 0, 0), phase: 0, rate: 0, range: 30_000,
};

/** How many fighters of each kind can be about at once. */
const fighters: Readonly<Record<FighterKind, number>> = { Wasp: 4, Raider: 4, Brute: 2, Patrol: 2 };

/** The places for fighters. */
export const fighterRoutes: readonly Route[] = features.opponents && features.combat
    ? (Object.keys(fighters) as FighterKind[]).flatMap(kind => Array.from({ length: fighters[kind] }, () => openRoute(kind, 30_000))) : [];
/** The places for shuttles. */
export const shuttleRoutes: readonly Route[] = features.shuttles ? Array.from({ length: 4 }, () => openRoute("Shuttle", 14_000)) : [];

const onCall = [...fighterRoutes, ...shuttleRoutes];
onCall.forEach((route, i) => { route.id = timetable.length + 1 + i; });

/** Every route, each at the place its id says. */
export const roster: readonly Route[] = [...timetable, droneRoute, ...onCall];

/** Until when a route isn't flown, in scene seconds, by its id. */
const missing = new Map<number, number>([droneRoute, ...onCall].map(({ id }) => [id, Infinity]));

/** Whether a route is flown at a scene time. */
export function flying(route: Route, time: number): boolean
{
    const until = missing.get(route.id);
    return until === undefined || time >= until;
}

/** Whether a route is only flown when its contact is sent out, rather than by the timetable. */
export function sentOut(route: Route): boolean
{
    return route.id >= droneRoute.id;
}

/** Takes a route's contact out of the sky until a scene time. */
export function standDown(route: Route, until: number): void
{
    missing.set(route.id, until);
}

/** Puts a route's contact back into the sky. */
export function standUp(route: Route): void
{
    missing.delete(route.id);
}
