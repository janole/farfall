import type { Earthwork } from "../groundwork.ts";
import { smoothRise, smoothstep } from "../terrain.ts";
import type { Direction } from "./habitability.ts";

// The ground under a road: cut into rises and filled over dips, so the road never climbs steeper
// than it may, level from side to side, with banks down to the natural ground. A road is a line of
// points; each stretch between two of them is an earthwork of its own (src/groundwork.ts), and as
// neighbours want the same height where they meet, the bed runs through without a step. Pure, so it
// runs in the worker and in Node.

/** A road's bed: the width that is level across and the width of the bank on either side at each end, in metres. */
export interface RoadShape {
    width: number;
    banks: readonly [number, number];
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

/** The size vertices see a road's earthwork at, in metres: its bed with the banks, so it shows before the bed alone would. */
export const bedSpan = 40;

/** Where a road goes on past a stretch's start and its end; null where it ends there. */
export type Onward = readonly [before: Direction | null, after: Direction | null];

/**
 * One stretch of roadbed on a planet of a radius, between two unit directions with the road's height
 * at each. Stretches meet at the plane that halves the bend between them, with the same height and
 * banks on both sides, so together they are one smooth bed; past the road's end it is rounded off.
 */
export function layStretch(radius: number, from: Direction, to: Direction, heights: readonly [number, number], { width, banks }: RoadShape, [before, after]: Onward): Earthwork
{
    const way = bearing(from, to);
    const start = before ? halfway(bearing(before, from), way) : way;
    const end = after ? halfway(way, bearing(to, after)) : way;
    const climb = heights[1] - heights[0];
    const widening = banks[1] - banks[0];
    const half = width / 2;
    const furthest = half + Math.max(...banks);
    return {
        span: bedSpan,
        at: (x, y, z, out) =>
        {
            const offset: [number, number, number] = [x - from[0], y - from[1], z - from[2]];
            const past = offset[0] * start[0] + offset[1] * start[1] + offset[2] * start[2];
            const left = (to[0] - x) * end[0] + (to[1] - y) * end[1] + (to[2] - z) * end[2];
            if (before && past < 0 || after && left <= 0) {return false;}
            // Beside the road the way to its middle line is square to it, past its end the way to that.
            const inside = past > 0 && left > 0;
            const along = inside ? offset[0] * way[0] + offset[1] * way[1] + offset[2] * way[2] : 0;
            const foot = past > 0 && left <= 0 ? to : from;
            offset[0] = x - foot[0] - along * way[0];
            offset[1] = y - foot[1] - along * way[1];
            offset[2] = z - foot[2] - along * way[2];
            const angle = Math.hypot(...offset);
            const away = angle * radius;
            if (away >= furthest) {return false;}
            const t = inside ? past / (past + left) : past > 0 ? 1 : 0;
            const bank = banks[0] + t * widening;
            if (away >= half + bank) {return false;}
            out.share = 1 - smoothstep(half, half + bank, away);
            out.height = heights[0] + t * climb;
            const steep = smoothRise(half, half + bank, away);
            const fall = angle > 0 ? -steep / angle : 0;
            // Where the bank widens along the road, a point beside it sinks deeper into it.
            const spread = steep * Math.max(0, away - half) / bank * widening;
            for (const c of [0, 1, 2] as const)
            {
                const forth = inside ? (start[c] - t * (start[c] - end[c])) / (past + left) / radius : 0;
                out.shareSlope[c] = fall * offset[c] + spread * forth;
                out.heightSlope[c] = climb * forth;
            }
            return true;
        },
    };
}

function bearing(from: Direction, to: Direction): Direction
{
    const [x, y, z] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length];
}

function halfway(a: Direction, b: Direction): Direction
{
    return bearing([-a[0], -a[1], -a[2]], b);
}
