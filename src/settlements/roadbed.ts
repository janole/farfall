import type { Earthwork } from "../groundwork.ts";
import { smoothRise, smoothstep } from "../terrain.ts";
import type { Direction } from "./habitability.ts";

// The ground under a road: cut into rises and filled over dips, so the road never climbs steeper
// than it may, level from side to side, with banks down to the natural ground. A road is a line of
// points; each stretch between two of them is an earthwork of its own (src/groundwork.ts), and as
// neighbours want the same height where they meet, the bed runs through without a step. Pure, so it
// runs in the worker and in Node.

/** A road's bed: the width that is level across and the width of the bank on either side, in metres. */
export interface RoadShape {
    width: number;
    bank: number;
}

/**
 * The heights a road takes over ground sampled every `apart` metres along it, climbing at most
 * `steepest` metres per metre: midway between the lowest such line above the ground and the
 * highest one below it, so what is cut from the rises about fills the dips.
 */
export function easeGrade(ground: readonly number[], apart: number, steepest: number): number[]
{
    const [above, below] = [[...ground], [...ground]];
    const climb = apart * steepest;
    const ease = (n: number, from: number): void =>
    {
        above[n] = Math.max(above[n] ?? 0, (above[from] ?? 0) - climb);
        below[n] = Math.min(below[n] ?? 0, (below[from] ?? 0) + climb);
    };
    for (let n = 1; n < ground.length; n++) {ease(n, n - 1);}
    for (let n = ground.length - 2; n >= 0; n--) {ease(n, n + 1);}
    return above.map((height, n) => (height + (below[n] ?? 0)) / 2);
}

/** One stretch of roadbed on a planet of a radius, between two unit directions with the road's height at each. */
export function layStretch(radius: number, from: Direction, to: Direction, heights: readonly [number, number], { width, bank }: RoadShape): Earthwork
{
    const along: Direction = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const squared = along[0] ** 2 + along[1] ** 2 + along[2] ** 2;
    const climb = heights[1] - heights[0];
    const half = width / 2;
    return {
        span: width,
        at: (x, y, z, out) =>
        {
            const t = Math.min(1, Math.max(0, ((x - from[0]) * along[0] + (y - from[1]) * along[1] + (z - from[2]) * along[2]) / squared));
            const [dx, dy, dz] = [x - from[0] - t * along[0], y - from[1] - t * along[1], z - from[2] - t * along[2]];
            const angle = Math.hypot(dx, dy, dz);
            const away = angle * radius;
            if (away >= half + bank) {return false;}
            out.share = 1 - smoothstep(half, half + bank, away);
            out.height = heights[0] + t * climb;
            const fall = angle > 0 ? -smoothRise(half, half + bank, away) / angle : 0;
            const rise = t > 0 && t < 1 ? climb / squared / radius : 0;
            out.shareSlope = [fall * dx, fall * dy, fall * dz];
            out.heightSlope = [rise * along[0], rise * along[1], rise * along[2]];
            return true;
        },
    };
}
