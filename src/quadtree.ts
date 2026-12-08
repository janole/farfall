import { faceCount, faceDirection, gridCoordinate, heightAt, heightRange, levelSpacing, maxLevel, patchKey, patchQuads, patchSize, planetRadius } from "./terrain.ts";
import type { WorldVec } from "./world.ts";

// The planet's quadtrees, one per cube face, and the choice of which level of detail covers which
// part of the ground. A node splits into four when the camera comes closer than a fixed multiple
// of its width, and merges back a little further out than that, so a camera hovering at the
// threshold doesn't flicker between levels. The choice depends on the camera's position only, not
// on where it looks, so turning never reshapes the tree. Pure 64-bit maths, so it runs in Node.

/** One square patch of a face at one level, with a bounding sphere around its ground. */
export interface QuadNode {
    key: string;
    face: number;
    level: number;
    x: number;
    y: number;
    /** Bounding sphere centre, world frame. */
    centre: WorldVec;
    radius: number;
    /** The four children once split, in row order. */
    children: QuadNode[] | null;
}

/** The most patches the planet may draw in one frame. */
export const patchBudget = 400;
/** The most planet triangles in one frame. */
export const triangleBudget = 800_000;

/** A node splits when the camera is nearer its bounding sphere than this many patch widths. */
export const splitFactor = 1.6;
/** It merges back beyond this many. */
const mergeFactor = splitFactor * 1.15;

// The bounding sphere from a 3 × 3 grid of ground samples at the node's own spacing, widened by a
// margin for peaks between the samples; ample, as it only decides splits and culling.
function makeNode(face: number, level: number, x: number, y: number): QuadNode
{
    const spacing = levelSpacing(level);
    const direction = [0, 0, 0];
    const samples: number[][] = [];
    let [low, high] = [Infinity, -Infinity];
    for (let j = 0; j <= 2; j++)
    {
        for (let i = 0; i <= 2; i++)
        {
            const u = gridCoordinate(level, x * patchQuads + i * patchQuads / 2);
            const v = gridCoordinate(level, y * patchQuads + j * patchQuads / 2);
            const [dx = 0, dy = 0, dz = 0] = faceDirection(face, u, v, direction);
            const h = heightAt(dx, dy, dz, spacing);
            samples.push([dx, dy, dz]);
            [low, high] = [Math.min(low, h), Math.max(high, h)];
        }
    }
    const margin = Math.min(heightRange.max - heightRange.min, 0.25 * patchSize(level)) + spacing;
    low = Math.max(heightRange.min, low - margin);
    high = Math.min(heightRange.max, high + margin);
    const [cx = 0, cy = 0, cz = 0] = samples[4] ?? [];
    const middle = planetRadius + (low + high) / 2;
    const centre = { x: cx * middle, y: cy * middle, z: cz * middle };
    let radius = 0;
    for (const [dx = 0, dy = 0, dz = 0] of samples)
    {
        for (const r of [planetRadius + low, planetRadius + high])
        {
            radius = Math.max(radius, Math.hypot(dx * r - centre.x, dy * r - centre.y, dz * r - centre.z));
        }
    }
    return { key: patchKey(face, level, x, y), face, level, x, y, centre, radius: radius * 1.01, children: null };
}

/** The six face roots. */
export function makeRoots(): QuadNode[]
{
    return Array.from({ length: faceCount }, (_, face) => makeNode(face, 0, 0, 0));
}

/** How far a world position is from a node's bounding sphere, zero inside it. */
export function nodeDistance(node: QuadNode, eye: WorldVec): number
{
    const { centre } = node;
    return Math.max(0, Math.hypot(centre.x - eye.x, centre.y - eye.y, centre.z - eye.z) - node.radius);
}

/** Whether a node lies wholly behind the horizon of the lowest possible ground, seen from a world position. */
export function beyondHorizon(node: QuadNode, eye: WorldVec): boolean
{
    const { centre, radius } = node;
    const distance = Math.hypot(centre.x - eye.x, centre.y - eye.y, centre.z - eye.z);
    const occluder = planetRadius + heightRange.min;
    const horizon = (r: number): number => Math.sqrt(Math.max(0, r * r - occluder * occluder));
    return distance - radius > horizon(Math.hypot(eye.x, eye.y, eye.z)) + horizon(Math.hypot(centre.x, centre.y, centre.z) + radius);
}

/** Splits and merges a node's subtree for a camera position. */
export function refine(node: QuadNode, eye: WorldVec): void
{
    const distance = nodeDistance(node, eye);
    const width = patchSize(node.level);
    if (node.children && distance > mergeFactor * width)
    {
        node.children = null;
    }
    else if (!node.children && node.level < maxLevel && distance < splitFactor * width)
    {
        const { face, level, x, y } = node;
        node.children = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([i = 0, j = 0]) => makeNode(face, level + 1, 2 * x + i, 2 * y + j));
    }
    if (node.children) {for (const child of node.children) {refine(child, eye);}}
}
