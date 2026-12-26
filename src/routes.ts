import { Matrix4, Quaternion, Vector3 } from "three/webgpu";

import type { Planet } from "./system.ts";
import { desert, home, moon, sun } from "./system.ts";

// Circles and narrow return loops share one clock. A route has no state to catch up
// when it comes back into range.
const turn = Math.PI * 2;
const north = new Vector3(0, 1, 0);

/** What flies a route. */
export type TrafficKind = "Satellite" | "Relay" | "Freighter" | "Aircraft" | "Drone";

/** Each kind's size across, in metres, for HUD marks and keeping clear of it. */
export const trafficSpans: Readonly<Record<TrafficKind, number>> = { Aircraft: 12, Freighter: 280, Satellite: 208, Relay: 520, Drone: 13 };

/** The two axes include their radii in metres; `id` is the route's place in the timetable, the same on every visit. */
export interface Route {
    id: number;
    kind: TrafficKind;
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
        id: 0,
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
        id: 0,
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
        id: 0,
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
        circuit(1400, 1250, turn * seed(4)),
        circuit(3200, 1650, turn * seed(5)),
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
    routes.forEach((route, i) => { route.id = i; });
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

const axes = new Matrix4();
const origin = new Vector3();
const facing = new Vector3();
const top = new Vector3();
const backwards = new Vector3(0, 0, 1);
const roll = new Quaternion();

/** How steeply a contact on a round course banks into its turn, in radians. */
function turnBank({ rate, a }: Route): number
{
    return Math.atan(rate ** 2 * a.length() / home.gravity);
}

/** Samples a world position at a scene time and how the contact is turned there. */
export function samplePose(route: Route, seconds: number, position: Vector3, orientation: Quaternion): void
{
    const { kind, a, b } = route;
    sampleRoute(route, seconds, position, facing);
    if (kind === "Aircraft") {top.subVectors(position, home.position).normalize();}
    else if (kind === "Freighter") {top.crossVectors(a, b).normalize();}
    else if (kind === "Drone") {top.crossVectors(b, a).normalize();}
    else
    {
        // Solar panels face the sun.
        top.subVectors(sun.position, position).normalize();
        facing.projectOnPlane(top);
    }
    orientation.setFromRotationMatrix(axes.lookAt(origin, facing, top));
    if (kind === "Aircraft" || kind === "Drone") {orientation.multiply(roll.setFromAxisAngle(backwards, -turnBank(route)));}
}

/** A route's state at a moment: world position, velocity and acceleration, and a local frame of unit vectors. */
export interface RouteMotion {
    position: Vector3;
    velocity: Vector3;
    acceleration: Vector3;
    forward: Vector3;
    up: Vector3;
    right: Vector3;
}

/** An empty motion to sample into. */
export function makeMotion(): RouteMotion
{
    return { position: new Vector3(), velocity: new Vector3(), acceleration: new Vector3(), forward: new Vector3(), up: new Vector3(), right: new Vector3() };
}

const unitA = new Vector3();
const unitB = new Vector3();

// The frame's forward is the velocity plus a tenth of the route's top speed along the same turn on a
// round circle. On circles that is the velocity's direction; on a freighter's narrow loop it keeps
// the frame from flipping round in a split second at each end, turning it over a few seconds instead.
/** Samples a route's motion and frame at a scene time. Up is away from Home, or for a freighter or drone the normal of its loop. */
export function sampleMotion(route: Route, seconds: number, motion: RouteMotion): RouteMotion
{
    const { centre, a, b, rate } = route;
    const angle = route.phase + rate * seconds;
    const x = Math.cos(angle);
    const y = Math.sin(angle);
    motion.position.copy(centre).addScaledVector(a, x).addScaledVector(b, y);
    motion.velocity.copy(b).multiplyScalar(x * rate).addScaledVector(a, -y * rate);
    motion.acceleration.copy(a).multiplyScalar(x).addScaledVector(b, y).multiplyScalar(-rate * rate);
    const steady = 0.1 * Math.abs(rate) * Math.max(a.length(), b.length()) * Math.sign(rate);
    unitA.copy(a).normalize();
    unitB.copy(b).normalize();
    motion.forward.copy(unitB).multiplyScalar(x * steady).addScaledVector(unitA, -y * steady).add(motion.velocity).normalize();
    if (route.kind === "Freighter") {motion.up.crossVectors(a, b);}
    else if (route.kind === "Drone") {motion.up.crossVectors(b, a);}
    else {motion.up.subVectors(motion.position, home.position);}
    motion.up.addScaledVector(motion.forward, -motion.up.dot(motion.forward) / motion.forward.lengthSq()).normalize();
    motion.right.crossVectors(motion.forward, motion.up);
    return motion;
}
