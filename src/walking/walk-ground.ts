import type { Jolt, Physics } from "../stillpine/physics.ts";
import { createPhysics } from "../stillpine/physics.ts";
import type { Solid } from "../stillpine/solids.ts";
import type { Ground } from "../stillpine/walker.ts";
import type { Footing, FootingRequest } from "./footing.ts";
import { footingCount, footingSize, footingSpacing } from "./footing.ts";
import type { WalkFrame } from "./frame.ts";

// The physics world of one frame (src/walking/frame.ts) with the ground streamed in round the walker:
// squares are asked for well before the walker gets there and let go only far behind it, as nothing
// in the world notices when the ground under it goes. Where there is no ground yet, nobody can stand,
// so a walker waits at the edge rather than falling. It gets the loaded Jolt and a way to ask for
// ground, so it runs in Node.

/** Squares nearer the walker than this are loaded, and those further than the second let go, in metres. */
export const reach = { load: 48, keep: 80 } as const;
/** Ground this far round the walker has to be there before it can start, in metres. */
const footRoom = 8;

/** A frame's physics and its ground. */
export interface WalkGround
{
    physics: Physics;
    frame: WalkFrame;
    ground: Ground;
    /** Takes over an answer; it goes into the physics on one of the next frames. */
    take: (footing: Footing) => void;
    /** Loads and lets go for the walker's place, and puts one square that has come into the physics; call once per frame. */
    follow: (x: number, z: number) => void;
    /** Whether a walker can start at a place: the ground round it is there, by default as far as a few steps go. */
    ready: (x: number, z: number, room?: number) => boolean;
    /** Puts other solids on it instead of those it has. */
    furnish: (solids: readonly Solid[]) => void;
    /** Squares in the physics now. */
    loaded: () => number;
    dispose: () => void;
}

/** What a ground needs from outside. */
export interface WalkGroundOptions
{
    /** Tells its answers from those for other frames. */
    id: number;
    body: number;
    frame: WalkFrame;
    /** Downward pull in metres per second squared. */
    gravity: number;
    /** What stands on it, in the frame. */
    solids: readonly Solid[];
    ask: (request: FootingRequest) => void;
    /** Told how long each square took to go into the physics, in milliseconds. */
    onAdded?: (milliseconds: number) => void;
}

/** A square: null while on its way. */
type Square = { footing: Footing; release: () => void } | null;

/** Starts a frame's physics, with nothing in it yet. */
export function makeWalkGround(jolt: Jolt, { id, body, frame, gravity, solids, ask, onAdded }: WalkGroundOptions): WalkGround
{
    let standing = solids;
    const physics = createPhysics(jolt, { gravity });
    const squares = new Map<string, Square>();
    const arrived: Footing[] = [];
    const key = (i: number, j: number): string => `${String(i)},${String(j)}`;
    const cell = (at: number): number => Math.floor(at / footingSize);

    // How far a place is from a square, zero inside it.
    const away = (i: number, j: number, x: number, z: number): number =>
    {
        const beside = (index: number, at: number): number => Math.max(index * footingSize - at, at - (index + 1) * footingSize, 0);
        return Math.hypot(beside(i, x), beside(j, z));
    };

    /** The squares within a distance of a place. */
    const round = (x: number, z: number, distance: number): [number, number][] =>
    {
        const found: [number, number][] = [];
        for (let i = cell(x - distance); i <= cell(x + distance); i++)
        {
            for (let j = cell(z - distance); j <= cell(z + distance); j++)
            {
                if (away(i, j, x, z) <= distance) {found.push([i, j]);}
            }
        }
        return found;
    };

    const add = (footing: Footing): void =>
    {
        const { i, j, heights } = footing;
        const start = performance.now();
        const here = standing.filter(({ x, z }) => cell(x) === i && cell(z) === j);
        const release = physics.addTile({ heights, count: footingCount, spacing: footingSpacing, origin: { x: i * footingSize, z: j * footingSize } }, here);
        squares.set(key(i, j), { footing, release });
        onAdded?.(performance.now() - start);
    };

    // A square's samples blended at a place, or undefined without the square.
    const sample = (x: number, z: number, part: "heights" | "depths"): number | undefined =>
    {
        const [i, j] = [cell(x), cell(z)];
        const values = squares.get(key(i, j))?.footing[part];
        if (!values) {return undefined;}
        const [along, down] = [(x - i * footingSize) / footingSpacing, (z - j * footingSize) / footingSpacing];
        const [column, row] = [Math.floor(along), Math.floor(down)];
        const [a, b] = [along - column, down - row];
        const at = (right: number, below: number): number => values[(row + below) * footingCount + column + right] ?? 0;
        return (at(0, 0) * (1 - a) + at(1, 0) * a) * (1 - b) + (at(0, 1) * (1 - a) + at(1, 1) * a) * b;
    };

    return {
        physics,
        frame,
        ground: {
            height: (x, z) => sample(x, z, "heights") ?? 0,
            // Water's edge is where it is no longer above the ground.
            canStand: (x, z) => (sample(x, z, "depths") ?? 1) < 0,
        },
        take: footing => { arrived.push(footing); },
        follow: (x, z) =>
        {
            for (const [name, square] of squares)
            {
                const [i = 0, j = 0] = name.split(",").map(Number);
                if (away(i, j, x, z) <= reach.keep) {continue;}
                square?.release();
                squares.delete(name);
            }
            const missing = round(x, z, reach.load).filter(([i, j]) => !squares.has(key(i, j)));
            for (const [i, j] of missing.sort((a, b) => away(...a, x, z) - away(...b, x, z)))
            {
                squares.set(key(i, j), null);
                ask({ id, body, frame, i, j });
            }
            const next = arrived.shift();
            // Unless it was let go again before it came.
            if (next && squares.get(key(next.i, next.j)) === null) {add(next);}
        },
        ready: (x, z, room = footRoom) => round(x, z, room).every(([i, j]) => Boolean(squares.get(key(i, j)))),
        furnish: next =>
        {
            const touched = new Set([...standing, ...next].map(({ x, z }) => key(cell(x), cell(z))));
            standing = next;
            for (const name of touched)
            {
                const square = squares.get(name);
                if (!square) {continue;}
                square.release();
                add(square.footing);
            }
        },
        loaded: () => [...squares.values()].filter(Boolean).length,
        dispose: () =>
        {
            squares.clear();
            physics.dispose();
        },
    };
}
