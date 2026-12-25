import { features } from "../features.ts";
import { naturalShare } from "../groundwork.ts";
import { tangents } from "../settlements/habitability.ts";
import { biomeAt } from "../surface.ts";
import type { Terrain } from "../terrain.ts";
import { faceCount, faceDirection, maxLevel, patchSize, random, surfaceAt } from "../terrain.ts";
import { clearedLand } from "./cleared.ts";
import type { ScatterLayer, SizeClass, Spot } from "./layers.ts";
import { rocks } from "./rocks.ts";
import { trees } from "./trees.ts";
import { undergrowth } from "./undergrowth.ts";

// Scatter tiles: squares of the cube faces' quadtree at one fixed level per size class, whatever
// level the ground under them is drawn at. A tile is a lattice of spots, each jittered inside its
// own cell and rolled from a hash of the planet's seed, the layer and its place, so an object is
// the same on every visit, in every order of loading and at every distance. Objects stand on the
// ground the ship stands on. The worker packs a tile into eight floats an object, which go to the
// GPU as they are. No three.js, so it also runs in Node.

/** Every layer there is; requests name one by its place here. */
export const layers: readonly ScatterLayer[] = features.forests ? [rocks, trees, undergrowth] : [rocks];

/** Spots along a tile's side. */
const tileSpots = 32;
/** The most objects a tile can hold. */
export const tileCapacity = tileSpots * tileSpots;
/** Floats an object takes: its centre from the tile's origin, its radius, a unit quaternion's x, y and z (w is positive), and its packed looks. */
export const objectFloats = 8;
/** Objects keep this much natural ground under them: none stand on roads, pads or levelled land. */
const leastNatural = 0.98;
/** Steps the frost and the tint are packed in. */
export const looksSteps = 64;

/** A tile: a layer, one of its size classes and a square of a planet's cube face. */
export interface TileRequest {
    key: string;
    /** The body's index in src/system.ts's list of planets. */
    body: number;
    layer: number;
    size: number;
    face: number;
    level: number;
    x: number;
    y: number;
}

/** A built tile. */
export interface TileData {
    key: string;
    /** Its origin relative to its planet's centre, in 64-bit metres; its objects are relative to it. */
    origin: [number, number, number];
    /** The objects one after the other, biggest first, objectFloats each. */
    objects: Float32Array;
    count: number;
    /** From the origin to the far side of the furthest object, in metres. */
    radius: number;
    /** How long the build took. */
    milliseconds: number;
}

/** The deepest quadtree level whose patches are at least a size class's tile width on a planet of a radius. */
export function tileLevel(radius: number, { tile }: SizeClass): number
{
    return Math.min(maxLevel, Math.max(0, Math.floor(Math.log2(patchSize(radius, 0) / tile))));
}

/** One number from an object's shape among all layers' shapes, tint and frost, the last two 0 to 1; exact in 32-bit floats. */
export function packLooks(shape: number, tint: number, frost: number): number
{
    const step = (v: number): number => Math.min(looksSteps - 1, Math.floor(v * looksSteps));
    return (shape * looksSteps + step(tint)) * looksSteps + step(frost);
}

/** A tile's squares are at most this many nominal widths from corner to middle, as the cube's bulge stretches some. */
const halfDiagonal = 0.95;

/** The tiles of a size class within a distance along the ground of a unit direction, nearest first. */
export function tilesNear(radius: number, body: number, layer: number, size: number, at: readonly [number, number, number], distance: number): TileRequest[]
{
    const sizeClass = layers[layer]?.classes[size];
    if (!sizeClass || distance <= 0) {return [];}
    const deepest = tileLevel(radius, sizeClass);
    const found: { tile: TileRequest; away: number }[] = [];
    const middle = [0, 0, 0];
    const visit = (face: number, level: number, x: number, y: number): void =>
    {
        const cells = 2 ** level;
        const [mx = 0, my = 0, mz = 0] = faceDirection(face, 2 * (x + 0.5) / cells - 1, 2 * (y + 0.5) / cells - 1, middle);
        // The angle from the chord, which keeps its precision for small ones.
        const away = 2 * Math.asin(Math.min(1, Math.hypot(mx - at[0], my - at[1], mz - at[2]) / 2)) * radius;
        if (away > distance + halfDiagonal * patchSize(radius, level)) {return;}
        if (level === deepest)
        {
            found.push({ tile: { key: [body, layer, size, face, x, y].join("/"), body, layer, size, face, level, x, y }, away });
            return;
        }
        for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {visit(face, level + 1, 2 * x + i, 2 * y + j);}
    };
    for (let face = 0; face < faceCount; face++) {visit(face, 0, 0, 0);}
    return found.sort((a, b) => a.away - b.away).map(({ tile }) => tile);
}

// A 32-bit seed from a spot's address.
function spotSeed(...address: readonly number[]): number
{
    let h = 0x9e_37_79_b9;
    for (const part of address)
    {
        h = Math.imul(h ^ part, 0x85_eb_ca_6b);
        h ^= h >>> 13;
        h = Math.imul(h, 0xc2_b2_ae_35);
        h ^= h >>> 16;
    }
    return h >>> 0;
}

// The quaternion that turns by `yaw` about +y and then takes +y to `up`, with a positive w, written at `offset`.
function putStance(out: Float32Array, offset: number, [x, y, z]: readonly [number, number, number], yaw: number): void
{
    const [s, c] = [Math.sin(yaw / 2), Math.cos(yaw / 2)];
    // Straight down there is no single way round; any will do.
    const w = Math.sqrt(Math.max(1e-9, (1 + y) / 2));
    const [tx, tz] = [z / (2 * w), -x / (2 * w)];
    const q = [tx * c - tz * s, w * s, tz * c + tx * s];
    const sign = w * c < 0 ? -1 : 1;
    for (let k = 0; k < 3; k++) {out[offset + k] = sign * (q[k] ?? 0);}
}

/** Builds a tile's objects from the planet's own ground. */
export function buildTile(terrain: Terrain, request: TileRequest): TileData
{
    const start = performance.now();
    const { key, face, level, x, y } = request;
    const layer = layers[request.layer];
    const sizeClass = layer?.classes[request.size];
    if (!layer || !sizeClass) {throw new Error(`No scatter size ${key}.`);}
    const [least, most] = sizeClass.radius;
    const firstShape = layers.slice(0, request.layer).reduce((sum, { shapes }) => sum + shapes, 0);
    const spacing = terrain.finestSpacing;
    const works = terrain.groundwork?.worksIn(request, spacing) ?? [];
    const cleared = clearedLand(terrain, request);
    const cells = tileSpots * 2 ** level;
    const at: number[] = [0, 0, 0];
    const direction = (i: number, j: number): [number, number, number] => faceDirection(face, 2 * i / cells - 1, 2 * j / cells - 1, at) as [number, number, number];
    const [ox, oy, oz] = direction((x + 0.5) * tileSpots, (y + 0.5) * tileSpots);
    const middle = terrain.radius + surfaceAt(terrain, ox, oy, oz, spacing, works).height;
    const origin: [number, number, number] = [ox * middle, oy * middle, oz * middle];
    const objects = new Float32Array(tileCapacity * objectFloats);
    let [count, radius] = [0, 0];
    for (let n = 0; n < tileCapacity; n++)
    {
        const next = random(spotSeed(terrain.seed, layer.seed, request.size, face, x, y, n));
        const [roughly, jitterX, jitterY, size, yaw, roll, shade] = [next(), next(), next(), next(), next(), next(), next()] as [number, number, number, number, number, number, number];
        const up = [...direction(x * tileSpots + n % tileSpots + jitterX, y * tileSpots + Math.floor(n / tileSpots) + jitterY)] as [number, number, number];
        const chance = roughly / sizeClass.share;
        if (chance >= layer.cover(terrain, up)) {continue;}
        const { height, depth } = surfaceAt(terrain, ...up, spacing, works);
        if (depth > -0.3 || naturalShare() < leastNatural) {continue;}
        const rolled = least * (most / least) ** (size ** 2.2);
        const slope = slopeAt(terrain, up, height, Math.max(2 * spacing, rolled), works);
        const spot: Spot = { at: up, height, steepness: Math.hypot(...slope), biome: terrain.kind === "earth" ? biomeAt(terrain, ...up, height - (terrain.seaLevel ?? 0)) : null, cleared: cleared(up) };
        if (chance >= layer.density(terrain, spot)) {continue;}
        const { shape, size: share, sunk, lean, frost, tint } = layer.place(terrain, spot, { radius: rolled, roll, tint: shade });
        const r = rolled * share;
        const offset = count++ * objectFloats;
        const standing = up.map((c, k) => c - lean * (slope[k] ?? 0));
        const length = Math.hypot(...standing);
        const rise = terrain.radius + height + (1 - sunk) * r * layer.rest;
        const centre = up.map((c, k) => c * rise - (origin[k] ?? 0));
        objects.set(centre, offset);
        objects[offset + 3] = r;
        putStance(objects, offset + 4, standing.map(c => c / length) as [number, number, number], 2 * Math.PI * yaw);
        objects[offset + 7] = packLooks(firstShape + shape, tint, frost);
        radius = Math.max(radius, Math.hypot(...centre) + r);
    }
    return { key, origin, objects: biggestFirst(objects, count), count, radius, milliseconds: performance.now() - start };
}

// The packed objects in order of size, so a picker can stop at the first that is too small for its distance.
function biggestFirst(objects: Float32Array, count: number): Float32Array
{
    const sorted = new Float32Array(count * objectFloats);
    const radius = (n: number): number => objects[n * objectFloats + 3] ?? 0;
    Array.from({ length: count }, (_, n) => n).sort((a, b) => radius(b) - radius(a))
        .forEach((from, to) => { sorted.set(objects.subarray(from * objectFloats, (from + 1) * objectFloats), to * objectFloats); });
    return sorted;
}

// The ground's slope at a unit direction, in metres per metre, from two more heights `step` metres away.
function slopeAt(terrain: Terrain, up: readonly [number, number, number], height: number, step: number, works: Parameters<typeof surfaceAt>[5]): [number, number, number]
{
    const slope: [number, number, number] = [0, 0, 0];
    for (const tangent of tangents(up))
    {
        const beside = up.map((c, k) => c + step / terrain.radius * (tangent[k] ?? 0));
        const length = Math.hypot(...beside);
        const [x, y, z] = beside.map(c => c / length) as [number, number, number];
        const rise = (surfaceAt(terrain, x, y, z, terrain.finestSpacing, works).height - height) / step;
        for (let k = 0; k < 3; k++) {slope[k] = (slope[k] ?? 0) + rise * (tangent[k] ?? 0);}
    }
    return slope;
}
