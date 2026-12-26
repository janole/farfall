import { Vector3 } from "three/webgpu";

import type { Route } from "./routes.ts";
import { trafficRoutes } from "./routes.ts";

// Everything that can fly about: Home's timetable and the practice drone, whose course is set when
// it is sent out (src/combat/drone.ts). A contact that has been destroyed is missing for a while,
// then its route is flown again. No drawing, so it runs in Node.

/** How long a destroyed contact is missing, in seconds. */
export const missingTime = 180;

const timetable = trafficRoutes();

/** The practice drone's course, out of use until it is sent out. */
export const droneRoute: Route = {
    id: timetable.length, kind: "Drone", centre: new Vector3(), a: new Vector3(0, 0, 1), b: new Vector3(1, 0, 0), phase: 0, rate: 0, range: 30_000,
};

/** Every route, each at the place its id says. */
export const roster: readonly Route[] = [...timetable, droneRoute];

/** Until when a route isn't flown, in scene seconds, by its id. */
const missing = new Map<number, number>([[droneRoute.id, Infinity]]);

/** Whether a route is flown at a scene time. */
export function flying(route: Route, time: number): boolean
{
    const until = missing.get(route.id);
    return until === undefined || time >= until;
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
