import type { TrafficKind } from "../routes.ts";

// What a hit does: shields take it first and come back after a while without one, the hull keeps
// what gets through. Shares from 0 to 1 are what the HUD shows; strengths and damage are in points,
// 100 of each being the player's. No three.js, so it runs in Node.

/** How whole a ship is: shields (null for a hull without any) and hull, 0 to 1. */
export interface Vitals {
    shield: number | null;
    hull: number;
}

/** A ship's condition: its vitals and the time since it was last hit, in seconds. */
export interface Health extends Vitals {
    sinceHit: number;
}

/** How much a ship can take, in points; no shields at 0. */
export interface Strength {
    shield: number;
    hull: number;
}

/** What does the damage. */
export type Harm = "laser" | "cannon" | "missile" | "crash";

/** What a hit came to. */
export type Outcome = "shield" | "hull" | "destroyed";

/** How well each kind of damage works on shields and on hulls: lasers strip shields, the cannon breaks hulls. */
export const effect: Readonly<Record<Harm, { shield: number; hull: number }>> = {
    laser: { shield: 1.4, hull: 0.7 },
    cannon: { shield: 0.6, hull: 1.3 },
    missile: { shield: 1, hull: 1 },
    crash: { shield: 1, hull: 1 },
};

/** Shields start to come back this long after the last hit, and take this long from nothing to full, in seconds. */
export const shieldTiming = { delay: 4, refill: 8 };

/** The player's own strength. */
export const ownStrength: Strength = { shield: 100, hull: 100 };

/** Every contact's strength; satellites, aircraft and shuttles fly without shields. */
export const strengths: Readonly<Record<TrafficKind, Strength>> = {
    Satellite: { shield: 0, hull: 220 },
    Relay: { shield: 500, hull: 900 },
    Freighter: { shield: 400, hull: 700 },
    Aircraft: { shield: 0, hull: 80 },
    Shuttle: { shield: 0, hull: 260 },
    Drone: { shield: 100, hull: 130 },
    Wasp: { shield: 45, hull: 60 },
    Raider: { shield: 80, hull: 100 },
    Brute: { shield: 160, hull: 220 },
    Patrol: { shield: 130, hull: 150 },
};

/** A ship nothing has happened to. */
export function whole({ shield }: Strength): Health
{
    return { shield: shield > 0 ? 1 : null, hull: 1, sinceHit: Infinity };
}

/** Takes a hit of some points: off the shields as long as they last, and the rest off the hull. */
export function strike(health: Health, strength: Strength, harm: Harm, points: number): Outcome
{
    health.sinceHit = 0;
    const works = effect[harm];
    let left = points;
    if (health.shield !== null && health.shield > 0)
    {
        const held = health.shield * strength.shield / works.shield;
        const taken = Math.min(left, held);
        left -= taken;
        health.shield = taken === held ? 0 : health.shield - taken * works.shield / strength.shield;
        if (left <= 0) {return "shield";}
    }
    health.hull = Math.max(0, health.hull - left * works.hull / strength.hull);
    return health.hull > 0 ? "hull" : "destroyed";
}

/** Lets the shields come back over a step without a hit; a ship never hit stays as it is, so a check can hold its numbers. */
export function mend(health: Health, dt: number): void
{
    const before = health.sinceHit;
    if (before === Infinity) {return;}
    health.sinceHit += dt;
    if (health.shield === null || health.shield >= 1 || health.hull <= 0) {return;}
    const time = Math.min(dt, health.sinceHit - Math.max(before, shieldTiming.delay));
    if (time > 0) {health.shield = Math.min(1, health.shield + time / shieldTiming.refill);}
}

/** Slower than this a knock does nothing, in m/s, and the points each m/s above it costs. */
export const crash = { harmless: 10, cost: 1.6 };

/** The damage of running into something at a speed square to its surface, in points. */
export function crashDamage(speed: number): number
{
    return Math.max(0, speed - crash.harmless) * crash.cost;
}
