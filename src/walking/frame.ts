import type { WorldVec } from "../world.ts";

// The flat ground a walker's physics lives on, laid over a round planet. A frame touches the planet
// at one point. A place in it is x and z along the ground there and y straight up, but y is counted
// along the planet's own radius at each place, from a fixed distance to the centre, and x and z are
// where that radius meets the plane. So heights carry over exactly, down is down everywhere, and what
// is left of the curve is a stretch of a few millionths a kilometre out. Everything is relative to the
// planet's centre, in 64 bits; only what the frame gives out is small enough for 32. Pure.

type Vec = readonly [number, number, number];

/** A flat frame on a planet. Its axes are unit vectors: x points across, y up and z back, right-handed. */
export interface WalkFrame
{
    /** Distance from the planet's centre at which y is zero, in metres. */
    datum: number;
    across: Vec;
    up: Vec;
    back: Vec;
}

/** A place in a frame, in metres. */
export type Place = [x: number, y: number, z: number];

/** The axes at one place of a frame: up is straight away from the planet there. */
export type Axes = Pick<WalkFrame, "across" | "up" | "back">;

const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function unit([x, y, z]: Vec): Vec
{
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length];
}

// Upright axes there, with x as near to `towards` as it can be.
function axesFor(up: Vec, towards: Vec): Axes
{
    const rise = dot(towards, up);
    const across = unit([towards[0] - up[0] * rise, towards[1] - up[1] * rise, towards[2] - up[2] * rise]);
    return { across, up, back: cross(across, up) };
}

/** A frame round a position relative to the planet's centre. Following on from another one it keeps its heights and its bearings, so a walk goes from one to the other by moving its place alone. */
export function makeFrame({ x, y, z }: WorldVec, from?: WalkFrame): WalkFrame
{
    const up = unit([x, y, z]);
    const towards = from?.across ?? (Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
    return { datum: from?.datum ?? Math.hypot(x, y, z), ...axesFor(up, towards) };
}

/** The unit direction from the planet's centre through a place, written into out. */
export function wayTo({ datum, across, up, back }: WalkFrame, x: number, z: number, out: [number, number, number]): Vec
{
    for (let c = 0; c < 3; c++) {out[c] = (up[c] ?? 0) * datum + (across[c] ?? 0) * x + (back[c] ?? 0) * z;}
    const length = Math.hypot(...out);
    for (let c = 0; c < 3; c++) {out[c] = (out[c] ?? 0) / length;}
    return out;
}

/** A place's position relative to the planet's centre. */
export function fromFrame(frame: WalkFrame, [x, y, z]: Readonly<Place>): WorldVec
{
    const way = wayTo(frame, x, z, [0, 0, 0]);
    const r = frame.datum + y;
    return { x: way[0] * r, y: way[1] * r, z: way[2] * r };
}

/** The place of a position relative to the planet's centre, on the frame's side of the planet. */
export function toFrame({ datum, across, up, back }: WalkFrame, { x, y, z }: WorldVec): Place
{
    const at = [x, y, z] as const;
    const scale = datum / dot(at, up);
    return [dot(at, across) * scale, Math.hypot(x, y, z) - datum, dot(at, back) * scale];
}

/** The upright axes at a place. */
export function axesAt(frame: WalkFrame, x: number, z: number): Axes
{
    return axesFor(wayTo(frame, x, z, [0, 0, 0]), frame.across);
}

/** The yaw that looks along a direction, as the walker counts it: 0 looks forward along -z and positive turns left. */
export function yawAlong({ across, back }: Axes, { x, y, z }: WorldVec): number
{
    return Math.atan2(-dot([x, y, z], across), -dot([x, y, z], back));
}
