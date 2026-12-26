import type { Terrain } from "../terrain.ts";
import { faceDirection, facePlace, gridCoordinate, maxLevel, patchQuads, surfaceAt } from "../terrain.ts";
import type { WalkFrame } from "./frame.ts";
import { wayTo } from "./frame.ts";

// The ground under a walker's feet, one square of a frame at a time: the heights of the triangles that
// are drawn at the deepest level, not of the finer ground between their corners, so feet and picture
// agree, and how deep the water is. Runs in the worker (src/planet-worker.ts). Pure.

/** Metres between two samples: a few to each drawn triangle. */
export const footingSpacing = 0.5;
/** A square's side in metres. */
export const footingSize = 32;
/** Samples along a side: both edges, and one more that only pads, as the physics asks for an even number. */
export const footingCount = footingSize / footingSpacing + 2;
/** The depth given for ground without any water near, in metres. */
const dry = -1000;

/** Which square to sample: of which frame, on which body, and its column and row in the frame. */
export interface FootingRequest
{
    /** Tells the frames that are asked for apart. */
    id: number;
    /** The body's index in src/system.ts's list of planets. */
    body: number;
    frame: WalkFrame;
    i: number;
    j: number;
}

/** A square of ground, row by row along x, then z. */
export interface Footing extends Pick<FootingRequest, "id" | "i" | "j">
{
    /** Heights in the frame, in metres. */
    heights: Float32Array;
    /** How far the ground lies below the water's level, negative on land. */
    depths: Float32Array;
    /** How long the sampling took. */
    milliseconds: number;
}

/** Samples a square of ground. */
export function sampleFooting(terrain: Terrain, { id, frame, i, j }: FootingRequest): Footing
{
    const start = performance.now();
    const heights = new Float32Array(footingCount * footingCount);
    const depths = new Float32Array(footingCount * footingCount);
    const drawn = drawnGround(terrain);
    const way: [number, number, number] = [0, 0, 0];
    for (let row = 0; row < footingCount; row++)
    {
        for (let column = 0; column < footingCount; column++)
        {
            wayTo(frame, i * footingSize + column * footingSpacing, j * footingSize + row * footingSpacing, way);
            const { height, depth } = drawn(...way);
            heights[row * footingCount + column] = terrain.radius + height - frame.datum;
            depths[row * footingCount + column] = depth;
        }
    }
    return { id, i, j, heights, depths, milliseconds: performance.now() - start };
}

/** The drawn ground's height above the radius and the water's depth in a unit direction; it keeps the corners it has worked out, so ask one for a small area only. */
export function drawnGround(terrain: Terrain): (x: number, y: number, z: number) => { height: number; depth: number }
{
    const spacing = terrain.finestSpacing;
    const lines = patchQuads * 2 ** maxLevel;
    const corners = new Map<string, readonly [number, number]>();
    const corner = (face: number, column: number, row: number): readonly [number, number] =>
    {
        const key = `${String(face)}/${String(column)}/${String(row)}`;
        let found = corners.get(key);
        if (!found)
        {
            const [x = 0, y = 0, z = 0] = faceDirection(face, gridCoordinate(maxLevel, column), gridCoordinate(maxLevel, row), [0, 0, 0]);
            const { height, depth } = surfaceAt(terrain, x, y, z, spacing);
            found = [height, Math.max(depth, dry)];
            corners.set(key, found);
        }
        return found;
    };
    return (x, y, z) =>
    {
        const { face, u, v } = facePlace(x, y, z);
        const [along, down] = [(u + 1) / 2 * lines, (v + 1) / 2 * lines];
        const [column, row] = [along, down].map(at => Math.min(lines - 1, Math.max(0, Math.floor(at)))) as [number, number];
        const [right, below] = [along - column, down - row];
        // As patchIndices cuts each quad: from its first corner to the one opposite.
        const near = corner(face, column, row);
        const far = corner(face, column + 1, row + 1);
        const side = right >= below ? corner(face, column + 1, row) : corner(face, column, row + 1);
        const [most, least] = [Math.max(right, below), Math.min(right, below)];
        const blend = (part: 0 | 1): number => near[part] * (1 - most) + side[part] * (most - least) + far[part] * least;
        return { height: blend(0), depth: blend(1) };
    };
}
