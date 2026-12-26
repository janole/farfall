import type { Quaternion } from "three/webgpu";
import { Vector3 } from "three/webgpu";

import type { TrafficKind } from "../routes.ts";

// What can be hit: every ship is a few boxes along its own axes, close enough to its hull to feel
// fair and cheap enough to test by the dozen. One test serves shots, missiles and ramming: something
// round moves from one point to another during a step while the ship moves and turns from one pose to
// the next. Taking each end into the ship's own frame at its own moment leaves a straight line
// against boxes at rest, so nothing slips through however fast either is. No drawing, so it runs in
// Node.

/** A box along a ship's own axes (-z ahead, +y up): its middle and half its size, in metres. */
export interface Box {
    middle: readonly [x: number, y: number, z: number];
    half: readonly [x: number, y: number, z: number];
}

/** Where a ship is and how it is turned. */
export interface Pose {
    position: Vector3;
    orientation: Quaternion;
}

/** The scales the satellites', freighters' and shuttles' models are built at (src/traffic-model.ts). */
const relay = 2.5;
const freighter = 23.04;
const shuttle = 2.56;

function box(x: number, y: number, z: number, halfX: number, halfY: number, halfZ: number, scale = 1): Box
{
    return { middle: [x * scale, y * scale, z * scale], half: [halfX * scale, halfY * scale, halfZ * scale] };
}

function cargoShip(scale: number): readonly Box[]
{
    return [box(0, 0.6, 0, 2.4, 2, 6, scale), box(0, -1.7, -0.5, 5, 1.4, 4, scale), box(0, -0.3, 2.3, 5.4, 0.8, 2.8, scale)];
}

const wasp = [box(0, 0, 0, 1, 0.8, 4), box(0, 0.5, 1, 5.5, 1.6, 1.8)];
const fighter = [box(0, 0, 0, 1.5, 0.9, 7), box(0, 0, 2.5, 5.7, 0.5, 2.7)];

/** The boxes of the player's ship, whichever its design. */
export const ownBoxes: readonly Box[] = fighter;

/** The boxes of each kind of contact. */
export const hulls: Readonly<Record<TrafficKind, readonly Box[]>> = {
    Aircraft: fighter,
    Patrol: fighter,
    Raider: fighter,
    Drone: wasp,
    Wasp: wasp,
    Brute: [box(0, 0, 0, 2.4, 2, 6, 1.28), box(0, -0.3, 2.3, 5.4, 0.8, 2.8, 1.28)],
    Shuttle: cargoShip(shuttle),
    Satellite: [box(0, 0, 0, 12, 11, 20), box(0, 0, 0, 104, 1.5, 24)],
    Relay: [box(0, 0, 0, 17, 14, 66, relay), box(0, 0, -35, 104, 1.5, 24, relay), box(0, 0, 35, 104, 1.5, 24, relay)],
    Freighter: cargoShip(freighter),
};

/** The radius of the ball round a ship's middle that holds all its boxes, in metres. */
export function reachOf(boxes: readonly Box[]): number
{
    return Math.max(...boxes.map(({ middle, half }) => Math.hypot(...middle.map((m, i) => Math.abs(m) + (half[i] ?? 0)))));
}

/** Where something first touches a ship: how far along its way, from 0 to 1, and which way the surface faces, in world terms. */
export interface Touch {
    at: number;
    normal: Vector3;
}

const from = new Vector3();
const to = new Vector3();
const way = new Vector3();
const closest = new Vector3();

function intoFrame({ position, orientation }: Pose, point: Vector3, target: Vector3): Vector3
{
    target.subVectors(point, position);
    const { x, y, z, w } = orientation;
    // The inverse turn, written out so a shot costs no quaternion of its own.
    const { x: px, y: py, z: pz } = target;
    const [tx, ty, tz] = [2 * (z * py - y * pz), 2 * (x * pz - z * px), 2 * (y * px - x * py)];
    return target.set(px + w * tx + z * ty - y * tz, py + w * ty + x * tz - z * tx, pz + w * tz + y * tx - x * ty);
}

/** The slab test of the way from `from` to `to` against one box grown by a radius; null for a miss, else the share and the side that was hit. */
function enter({ middle, half }: Box, radius: number): { at: number; axis: number; side: number } | null
{
    let [entry, exit, axis, side] = [-Infinity, Infinity, 0, 1];
    let [shallowest, outAxis, outSide] = [Infinity, 0, 1];
    for (let i = 0; i < 3; i++)
    {
        const start = from.getComponent(i) - (middle[i] ?? 0);
        const step = way.getComponent(i);
        const reach = (half[i] ?? 0) + radius;
        const depth = reach - Math.abs(start);
        if (depth < shallowest) {[shallowest, outAxis, outSide] = [depth, i, start < 0 ? -1 : 1];}
        if (Math.abs(step) < 1e-12)
        {
            if (depth < 0) {return null;}
            continue;
        }
        const near = (-Math.sign(step) * reach - start) / step;
        if (near > entry) {[entry, axis, side] = [near, i, -Math.sign(step)];}
        exit = Math.min(exit, (Math.sign(step) * reach - start) / step);
    }
    // Inside from the start: out the shortest way.
    if (shallowest >= 0) {return { at: 0, axis: outAxis, side: outSide };}
    return entry <= exit && entry >= 0 && entry <= 1 ? { at: entry, axis, side } : null;
}

/** Whether something of a radius moving from `start` to `end` during a step touches a ship that moves from one pose to another meanwhile, and where first. */
export function sweep(boxes: readonly Box[], reach: number, before: Pose, now: Pose, start: Vector3, end: Vector3, radius: number): Touch | null
{
    intoFrame(before, start, from);
    way.subVectors(intoFrame(now, end, to), from);
    const share = Math.max(0, Math.min(1, -from.dot(way) / Math.max(way.lengthSq(), 1e-12)));
    if (closest.copy(from).addScaledVector(way, share).length() > reach + 2 * radius) {return null;}
    let first: ReturnType<typeof enter> = null;
    for (const each of boxes)
    {
        const found = enter(each, radius);
        if (found && (!first || found.at < first.at)) {first = found;}
    }
    if (!first) {return null;}
    const normal = new Vector3().setComponent(first.axis, first.side).applyQuaternion(now.orientation);
    return { at: first.at, normal };
}
