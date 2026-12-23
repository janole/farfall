import type { Earthwork, GroundSquare, Groundwork } from "../groundwork.ts";
import { shownBy } from "../groundwork.ts";
import type { Terrain } from "../terrain.ts";
import { faceDirection, patchSize } from "../terrain.ts";
import type { Direction } from "./habitability.ts";
import type { Road, RoadNet, RoadRank } from "./road-net.ts";
import { roadPoint } from "./road-net.ts";
import { bedSpan, layStretch } from "./roadbed.ts";
import { angleBetween } from "./sites.ts";

// The roads' beds as earthworks, found square by square. The roads of a whole block of the cube
// face are worked out at once and cut into stretches, and a patch or a point gets those that reach
// it. Working roads out takes tens of milliseconds where nobody has been yet, so whoever knows them
// already can hand them over. Pure, so it runs in the workers, on the main thread and in Node.

/** A road's paved width, by its rank, in metres. */
export const roadWidths: Record<RoadRank, number> = { highway: 13, lane: 6 };
/** The level ground beside the paving on each side, in metres. */
const verge = 2;
/** A bank's least and greatest width, and how much wider it gets per metre cut or filled. */
const bankWidth = { least: 9, most: 60, perMetre: 2.2 } as const;
/** Roads are looked up for blocks about this wide, in metres. */
const blockWidth = 3700;
/** Blocks kept worked out. */
const blocksKept = 512;

/** One stretch of a road's bed, with a circle round all it reaches. */
interface Stretch {
    work: Earthwork;
    middle: Direction;
    reach: number;
}

/** The roads of one block, as its key and the roads in the order their beds apply. */
export interface RoadBlock {
    key: number;
    roads: readonly Road[];
}

/** The roads' beds, and a way to share the roads they were made from. */
export interface RoadWorks extends Groundwork {
    /** The blocks within a distance of a unit direction, in metres, with their roads. */
    blocksNear: (at: Direction, distance: number) => RoadBlock[];
    /** Takes over blocks worked out elsewhere from the same planet. */
    learn: (blocks: readonly RoadBlock[]) => void;
}

const nothing: readonly Earthwork[] = [];

/** The beds of all of a planet's roads, worked out block by block as they are asked for. */
export function roadWorks({ radius }: Terrain, net: RoadNet): RoadWorks
{
    const level = Math.max(0, Math.round(Math.log2(Math.PI / 2 * radius / blockWidth)));
    const perFace = 2 ** level;
    const known = new Map<number, readonly Road[]>();
    const beds = new Map<number, Stretch[]>();
    /** The last single point's square and its works: a flight asks for the same one many times. */
    let last: { square: GroundSquare; works: readonly Earthwork[] } | null = null;

    function middleOf({ face, level: depth, x, y }: GroundSquare): Direction
    {
        const [a = 0, b = 0, c = 0] = faceDirection(face, 2 * (x + 0.5) / 2 ** depth - 1, 2 * (y + 0.5) / 2 ** depth - 1, [0, 0, 0]);
        return [a, b, c];
    }

    // A circle round a square of a level; a square is at most a little wider than its nominal size.
    const around = (depth: number): number => patchSize(radius, depth) * 0.85;

    function roadsOf(key: number): readonly Road[]
    {
        let roads = known.get(key);
        if (!roads)
        {
            const square = { face: Math.floor(key / perFace / perFace), level, x: key % perFace, y: Math.floor(key / perFace) % perFace };
            roads = net.roadsNear(middleOf(square), around(level) + bankWidth.most);
            if (known.size >= blocksKept) {known.clear();}
            known.set(key, roads);
        }
        return roads;
    }

    function bedsOf(key: number, square: GroundSquare): Stretch[]
    {
        let stretches = beds.get(key);
        if (!stretches)
        {
            const middle = middleOf(square);
            stretches = roadsOf(key).flatMap(road => bed(road, radius, middle, around(level)));
            if (beds.size >= blocksKept) {beds.clear();}
            beds.set(key, stretches);
        }
        return stretches;
    }

    return {
        worksIn: (square, spacing) =>
        {
            const { face, level: depth, x, y } = square;
            if (depth < level || shownBy(bedSpan, spacing) <= 0) {return nothing;}
            if (last && last.square.face === face && last.square.level === depth && last.square.x === x && last.square.y === y) {return last.works;}
            const [i, j] = [x >> (depth - level), y >> (depth - level)];
            const middle = middleOf(square);
            const works = bedsOf((face * perFace + j) * perFace + i, { face, level, x: i, y: j })
                .filter(stretch => angleBetween(middle, stretch.middle) * radius < around(depth) + stretch.reach)
                .map(({ work }) => work);
            last = { square: { face, level: depth, x, y }, works };
            return works;
        },
        blocksNear: (at, distance) =>
        {
            const found: RoadBlock[] = [];
            const visit = (square: GroundSquare): void =>
            {
                if (angleBetween(at, middleOf(square)) * radius > distance + around(square.level) * (square.level < 3 ? 1.3 : 1)) {return;}
                const { face, x, y } = square;
                if (square.level === level)
                {
                    const key = (face * perFace + y) * perFace + x;
                    found.push({ key, roads: roadsOf(key) });
                    return;
                }
                for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {visit({ face, level: square.level + 1, x: 2 * x + a, y: 2 * y + b });}
            };
            for (let face = 0; face < 6; face++) {visit({ face, level: 0, x: 0, y: 0 });}
            return found;
        },
        learn: blocks =>
        {
            if (known.size + blocks.length > blocksKept) {known.clear();}
            for (const { key, roads } of blocks) {known.set(key, roads);}
        },
    };
}

// The part of a road's bed that reaches into a circle, as one earthwork per stretch between two of its points.
function bed(road: Road, radius: number, middle: Direction, within: number): Stretch[]
{
    const { rank, heights, ground } = road;
    const width = roadWidths[rank] + 2 * verge;
    const bankAt = (n: number): number => Math.min(bankWidth.most, bankWidth.least + bankWidth.perMetre * Math.abs((heights[n] ?? 0) - (ground[n] ?? 0)));
    const stretches: Stretch[] = [];
    for (let n = 1; n < heights.length; n++)
    {
        const [from, to] = [roadPoint(road, n - 1), roadPoint(road, n)];
        const halfway: Direction = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
        const banks = [bankAt(n - 1), bankAt(n)] as const;
        const reach = angleBetween(from, to) * radius / 2 + width / 2 + Math.max(...banks);
        if (angleBetween(middle, halfway) * radius >= within + reach) {continue;}
        stretches.push({ work: layStretch(radius, from, to, [heights[n - 1] ?? 0, heights[n] ?? 0], { width, banks }, [n > 1 ? roadPoint(road, n - 2) : null, n + 1 < heights.length ? roadPoint(road, n + 1) : null]), middle: halfway, reach });
    }
    return stretches;
}
