import type { Direction } from "../settlements/habitability.ts";
import { unit } from "../settlements/sites.ts";
import { smoothstep } from "../terrain.ts";
import type { WorldVec } from "../world.ts";

// The flat frame of a map sheet: each place lies at its true distance and direction from the
// sheet's middle (an azimuthal equidistant projection). The sheet's up is north at its middle, by
// the planet's spin axis. North turns as one moves across a sheet, so how a ship is turned on it is
// measured against the sheet's own axes, carried along the ground from the middle to the ship.
// Places are relative to the planet's centre, at any height. Started from src/settlements/map-sheet.ts
// of an earlier trial. No page and no three.js, so it runs in the worker and in Node.

/** A sheet's place on its planet. */
export interface SheetFrame {
    /** The unit direction of its middle, and those of its right and up along the ground there. */
    middle: Direction;
    east: Direction;
    north: Direction;
    /** The planet's radius, in metres. */
    radius: number;
}

/** A place on a sheet, in metres right and up from its middle. */
export type SheetPoint = [x: number, y: number];

/** Which way north is on a sheet: clockwise from its up in radians, and how far to trust it, 0 at a pole to 1 well away from it. */
export interface SheetNorth {
    turn: number;
    sure: number;
}

/** Closer to a pole than the first share of what a map shows, its north mark is gone; from the second on it is wholly there. It would whirl round as a ship passes by. */
const poleFade = [0.04, 0.2] as const;

function dot(a: Direction, b: Direction): number
{
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sum(a: Direction, share: number, b: Direction): Direction
{
    return [a[0] + share * b[0], a[1] + share * b[1], a[2] + share * b[2]];
}

/** Lays a sheet's frame at a place on a planet of a radius and unit spin axis. */
export function layFrame(at: WorldVec, axis: Direction, radius: number): SheetFrame
{
    const middle = unit(at);
    const along = sum(axis, -dot(axis, middle), middle);
    // At a pole itself every way is north or south, so any fixed one will do.
    const [ax, ay, az] = middle;
    const [x, y, z] = Math.hypot(...along) > 1e-9 ? along : sum([ay, az, ax], -(ax * ay + ay * az + az * ax), middle);
    const north = unit({ x, y, z });
    const east: Direction = [north[1] * middle[2] - north[2] * middle[1], north[2] * middle[0] - north[0] * middle[2], north[0] * middle[1] - north[1] * middle[0]];
    return { middle, east, north, radius };
}

/** Where a unit direction from the planet's centre lies on a sheet. */
export function onSheet({ middle, east, north, radius }: SheetFrame, at: Direction): SheetPoint
{
    const [x, y] = [dot(at, east), dot(at, north)];
    const across = Math.sqrt(x * x + y * y);
    const far = Math.atan2(across, dot(at, middle)) * radius;
    // The middle itself, or the planet's far side, which lies every way at once.
    return across === 0 ? [far, 0] : [far * x / across, far * y / across];
}

/** The unit direction of a place on a sheet. */
export function fromSheet({ middle, east, north, radius }: SheetFrame, x: number, y: number): Direction
{
    const far = Math.sqrt(x * x + y * y);
    if (far === 0) {return middle;}
    const [c, s] = [Math.cos(far / radius), Math.sin(far / radius) / far];
    const along = (i: 0 | 1 | 2): number => middle[i] * c + (east[i] * x + north[i] * y) * s;
    return [along(0), along(1), along(2)];
}

/** How far a way at a place is turned from a sheet's up, clockwise in radians, such as a ship's nose. Straight up or down it means nothing and is 0. */
export function turnOn({ middle, east, north }: SheetFrame, at: Direction, way: Direction): number
{
    // The sheet's axes, carried from its middle to the place along the straight way there.
    const between = sum(middle, 1, at);
    const apart = Math.max(1e-9, 1 + dot(middle, at));
    const [right, up] = [sum(east, -dot(east, at) / apart, between), sum(north, -dot(north, at) / apart, between)];
    return Math.atan2(dot(way, right), dot(way, up));
}

/** Which way north is at a place on a sheet, on a map that shows the ground up to a distance in metres. */
export function northOn(frame: SheetFrame, at: Direction, axis: Direction, shown: number): SheetNorth
{
    const along = sum(axis, -dot(axis, at), at);
    const fromPole = Math.asin(Math.min(1, Math.hypot(...along))) * frame.radius;
    return { turn: turnOn(frame, at, along), sure: smoothstep(...poleFade, fromPole / shown) };
}
