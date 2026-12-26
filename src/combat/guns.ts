import type { Vector3 } from "three/webgpu";

import type { Vec } from "../lead.ts";
import { cannonSpeed, gunRange, leadTime } from "../lead.ts";
import type { Harm } from "./damage.ts";

// The ship's two guns. The laser's beam is there at once but spreads, so it is for close by; the
// cannon's shots take their time and need the lead. Both heat the ship and lock up when it is too
// hot. The guns sit on swivels: with the nose nearly on the lead mark they turn the last bit
// themselves, by the same rule that makes the mark light up. No drawing, so it runs in Node.

/** The guns, in the order they are switched through. */
export type GunName = "laser" | "cannon";

/** What a gun does. */
export interface Gun {
    harm: Harm;
    /** Points a hit takes, and the share left of them at the end of the range, falling off from `full` metres on. */
    points: number;
    far: number;
    full: number;
    range: number;
    /** How fast its shots leave, relative to the ship, in m/s; Infinity for a beam. */
    speed: number;
    /** Seconds between shots, and the heat each one makes, from 0 to 1. */
    every: number;
    heat: number;
}

/** The player's guns. */
export const guns: Readonly<Record<GunName, Gun>> = {
    laser: { harm: "laser", points: 7, far: 0.4, full: 900, range: 1800, speed: Infinity, every: 0.16, heat: 0.052 },
    cannon: { harm: "cannon", points: 12, far: 1, full: gunRange, range: gunRange, speed: cannonSpeed, every: 0.2, heat: 0.05 },
};

/** The points a hit takes at a distance. */
export function pointsAt({ points, far, full, range }: Gun, distance: number): number
{
    if (distance <= full) {return points;}
    return points * (1 - (1 - far) * Math.min(1, (distance - full) / (range - full)));
}

/** Where a gun has to point to hit something at `offset` moving at `velocity`, both relative to the ship, written to `out`; null out of range or when a shot never gets there. */
export function aimPoint({ speed, range }: Gun, offset: Vec, velocity: Vec, out: Vector3): Vector3 | null
{
    if (Math.hypot(offset.x, offset.y, offset.z) > range) {return null;}
    if (speed === Infinity) {return out.set(offset.x, offset.y, offset.z);}
    return leadTime(offset, velocity, speed, out) === null ? null : out;
}

/** How far the guns swivel off the nose, in radians, and how much further they reach for something large and near, as a share of half its size. */
export const swivel = { angle: 0.028, size: 0.8 };

/** Whether the guns reach an aim point from where the nose points. */
export function onTarget(nose: Vector3, aim: Vector3, span: number): boolean
{
    return nose.angleTo(aim) <= swivel.angle + Math.atan(swivel.size * span / 2 / Math.max(aim.length(), 1));
}

/** Locked by heat, the guns fire again once it is down to this. */
export const cooled = 0.6;

/** What holds the trigger back between shots. */
export interface Trigger {
    /** Seconds until the next shot. */
    wait: number;
    overheated: boolean;
    /** Which side the next shot comes from, 1 for right. */
    side: 1 | -1;
}

/** A gun ready to fire. */
export function makeTrigger(): Trigger
{
    return { wait: 0, overheated: false, side: 1 };
}

/** One step of the trigger; returns whether a shot leaves, which heats `vitals`. */
export function pullTrigger(trigger: Trigger, gun: Gun, vitals: { heat: number }, held: boolean, dt: number): boolean
{
    trigger.wait = Math.max(0, trigger.wait - dt);
    if (trigger.overheated && vitals.heat <= cooled) {trigger.overheated = false;}
    if (!held || trigger.overheated || trigger.wait > 1e-9) {return false;}
    trigger.wait = gun.every;
    trigger.side = trigger.side === 1 ? -1 : 1;
    vitals.heat = Math.min(1, vitals.heat + gun.heat);
    trigger.overheated = vitals.heat >= 1;
    return true;
}
