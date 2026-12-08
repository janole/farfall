import type { Role } from "./palette.ts";
import { color } from "./palette.ts";

// The planet's shape, worked out in 64-bit JS numbers so the worker that builds patches and the
// flight model that stands on the ground agree to the last bit. Nothing here touches three.js or
// the DOM, so it runs in the worker and in Node.
//
// The planet is a cube blown up into a sphere: six faces, each cut into a quadtree of square
// patches of 32 × 32 quads. Grid coordinates are dyadic fractions of a face, so two patches compute
// a shared edge vertex from identical numbers, across faces too. Heights are seeded fractal noise
// on the unit sphere: broad continents, ridged mountains masked by them, and fine detail down to a
// few metres. A patch leaves out the octaves too fine for its vertex spacing, so the deepest level
// is exactly the ground the ship stands on.

/** The planet's radius in metres: a tenth of Earth's. Change it to try another size. */
export const planetRadius = 600_000;
/** Quads along a patch's side. */
export const patchQuads = 32;
/** The deepest quadtree level; its quads are about 2 m across. */
export const maxLevel = 14;
/** Bounds on the ground's height above the radius, in metres, for culling and bounds. */
export const heightRange = { min: -2500, max: 9500 } as const;

const side = patchQuads + 1;
/** Vertices in one patch: the grid, then a skirt along each of the four edges. */
export const patchVertices = side * side + 4 * side;
/** Triangles in one patch, skirts included. */
export const patchTriangles = 2 * patchQuads * patchQuads + 4 * 2 * patchQuads;

/** The nominal vertex spacing of a level, in metres. */
export function levelSpacing(level: number): number
{
    return planetRadius * Math.PI / 2 / 2 ** level / patchQuads;
}

/** The nominal width of a level's patches, in metres. */
export function patchSize(level: number): number
{
    return levelSpacing(level) * patchQuads;
}

// Each face as its outward normal n and two in-face axes a and b with a × b = n, so triangles wound
// a, then b face outward on every face. The north pole (+y) is the centre of face 2.
const faces = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
] as const;

/** The number of cube faces. */
export const faceCount = faces.length;

/** The point on the unit sphere for face coordinates u, v in [-1, 1], written into out. */
export function faceDirection(face: number, u: number, v: number, out: number[]): number[]
{
    const [n, a, b] = faces[face] ?? faces[0];
    const x = n[0] + u * a[0] + v * b[0];
    const y = n[1] + u * a[1] + v * b[1];
    const z = n[2] + u * a[2] + v * b[2];
    // The spherified cube: spreads the quads more evenly than normalising the cube point would.
    const [x2, y2, z2] = [x * x, y * y, z * z];
    out[0] = x * Math.sqrt(1 - y2 / 2 - z2 / 2 + y2 * z2 / 3);
    out[1] = y * Math.sqrt(1 - z2 / 2 - x2 / 2 + z2 * x2 / 3);
    out[2] = z * Math.sqrt(1 - x2 / 2 - y2 / 2 + x2 * y2 / 3);
    return out;
}

/** A face coordinate in [-1, 1] for grid line `line` of a level, counted across the whole face. */
export function gridCoordinate(level: number, line: number): number
{
    return -1 + 2 * line / (patchQuads * 2 ** level);
}

/** The planet's seed: the same seed always gives the same planet. */
export const planetSeed = 20_395_831;

// A seeded permutation table for gradient noise, and a random offset per octave so the octaves
// don't line up at the origin.
function random(seed: number): () => number
{
    let state = seed >>> 0;
    return () =>
    {
        state = (state + 0x6d_2b_79_f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
}

const next = random(planetSeed);
const perm = new Uint8Array(512);
{
    const order = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--)
    {
        const j = Math.floor(next() * (i + 1));
        [order[i], order[j]] = [order[j] ?? 0, order[i] ?? 0];
    }
    for (let i = 0; i < 512; i++) {perm[i] = order[i & 255] ?? 0;}
}
const offsets = Array.from({ length: 64 }, () => 1000 * next());

function fade(t: number): number
{
    return t * t * t * (t * (t * 6 - 15) + 10);
}

function grad(hash: number, x: number, y: number, z: number): number
{
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

function lerp(a: number, b: number, t: number): number
{
    return a + (b - a) * t;
}

// Improved Perlin noise in three dimensions, roughly in [-1, 1].
function noise(x: number, y: number, z: number): number
{
    const [fx, fy, fz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
    const [X, Y, Z] = [fx & 255, fy & 255, fz & 255];
    [x, y, z] = [x - fx, y - fy, z - fz];
    const [u, v, w] = [fade(x), fade(y), fade(z)];
    const p = (i: number): number => perm[i] ?? 0;
    const A = p(X) + Y, AA = p(A) + Z, AB = p(A + 1) + Z;
    const B = p(X + 1) + Y, BA = p(B) + Z, BB = p(B + 1) + Z;
    return lerp(
        lerp(lerp(grad(p(AA), x, y, z), grad(p(BA), x - 1, y, z), u), lerp(grad(p(AB), x, y - 1, z), grad(p(BB), x - 1, y - 1, z), u), v),
        lerp(lerp(grad(p(AA + 1), x, y, z - 1), grad(p(BA + 1), x - 1, y, z - 1), u), lerp(grad(p(AB + 1), x, y - 1, z - 1), grad(p(BB + 1), x - 1, y - 1, z - 1), u), v),
        w,
    );
}

/** One band of octaves: its first frequency on the unit sphere, its octave count and gain. */
interface Band {
    frequency: number;
    octaves: number;
    gain: number;
    /** Index of its first octave's offset. */
    seed: number;
}

const continents: Band = { frequency: 1.1, octaves: 5, gain: 0.5, seed: 0 };
const ridges: Band = { frequency: 6, octaves: 7, gain: 0.5, seed: 8 };
// Down to a wavelength of about 3.7 m, twice the deepest level's spacing.
const detail: Band = { frequency: 40, octaves: 13, gain: 0.6, seed: 16 };

// How much of an octave a vertex spacing can show: all of it at a wavelength of two spacings or
// more, none at one spacing, so octaves fade in as the levels deepen instead of aliasing.
function octaveWeight(frequency: number, spacing: number): number
{
    const wavelength = planetRadius / frequency;
    return Math.min(1, Math.max(0, wavelength / spacing - 1));
}

/** The mean of a ridged octave, (1 - |noise|)², measured over many samples. */
const ridgedMean = 0.6316;

// A band's sum, scaled so that its full amplitude would be 1; `ridged` folds each octave into a
// sharp crest. An octave a spacing can't show counts with its mean, so coarse levels keep the
// mountains' bulk and only lose their detail.
function bandSum(band: Band, x: number, y: number, z: number, spacing: number, ridged: boolean): number
{
    let [sum, amplitude, total, frequency] = [0, 1, 0, band.frequency];
    for (let o = 0; o < band.octaves; o++)
    {
        total += amplitude;
        const weight = octaveWeight(frequency, spacing);
        const mean = ridged ? ridgedMean : 0;
        sum += (1 - weight) * amplitude * mean;
        if (weight > 0)
        {
            const shift = offsets[band.seed + o] ?? 0;
            const n = noise(x * frequency + shift, y * frequency - shift, z * frequency + shift * 0.5);
            const value = ridged ? (1 - Math.abs(n)) ** 2 : n;
            sum += weight * amplitude * value;
        }
        amplitude *= band.gain;
        frequency *= 2;
    }
    return sum / total;
}

function smoothstep(edge0: number, edge1: number, x: number): number
{
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
}

/** The ground's height above the radius at a unit direction, showing only what a vertex spacing can. */
export function heightAt(x: number, y: number, z: number, spacing: number): number
{
    const land = bandSum(continents, x, y, z, spacing, false);
    const highland = smoothstep(0.02, 0.3, land);
    const crest = Math.max(0, bandSum(ridges, x, y, z, spacing, true) - 0.3) / 0.7;
    const rough = bandSum(detail, x, y, z, spacing, false);
    return 2200 * land + 7500 * highland * crest * crest + 260 * (0.4 + highland) * rough;
}

/** The finest vertex spacing, at which heightAt gives the ground the ship stands on. */
export const finestSpacing = levelSpacing(maxLevel);

// Palette roles as linear-light RGB for vertex colours: three.js treats palette colours as sRGB
// and vertex colours as linear.
function linear(role: Role): [number, number, number]
{
    const hex = color(role);
    const channel = (shift: number): number =>
    {
        const c = (hex >> shift & 255) / 255;
        return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return [channel(16), channel(8), channel(0)];
}

const [lowland, grass, rock, snow] = [linear("lowland"), linear("planetLand"), linear("rock"), linear("snow")];

function mix(a: number[], b: readonly number[], t: number): void
{
    for (let i = 0; i < 3; i++) {a[i] = lerp(a[i] ?? 0, b[i] ?? 0, t);}
}

// The ground's colour by height and slope (0 flat, 1 a vertical wall): low basins, grass, bare
// rock on steep slopes and high up, snow on the high flats.
function groundColour(height: number, slope: number, out: number[]): void
{
    out.splice(0, 3, ...lowland);
    mix(out, grass, smoothstep(-600, 200, height));
    mix(out, rock, Math.max(smoothstep(0.18, 0.32, slope), smoothstep(2500, 4000, height)));
    mix(out, snow, smoothstep(4500, 5500, height) * (1 - smoothstep(0.3, 0.45, slope)));
}

/** Which patch to build: a face, a level and the patch's column and row on that level. */
export interface PatchRequest {
    key: string;
    face: number;
    level: number;
    x: number;
    y: number;
}

/** A built patch: vertices relative to its origin, plus the numbers the main thread needs. */
export interface PatchData {
    key: string;
    /** The patch's world position, in 64-bit metres; vertices are relative to it. */
    origin: [number, number, number];
    positions: Float32Array;
    normals: Float32Array;
    colours: Float32Array;
    /** Distance from the origin to the furthest vertex. */
    radius: number;
    minHeight: number;
    maxHeight: number;
    /** How long the build took. */
    milliseconds: number;
}

/** A patch's identity as a string, for maps and messages. */
export function patchKey(face: number, level: number, x: number, y: number): string
{
    return [face, level, x, y].join("/");
}

// The grid is worked out with a one-vertex border so normals at the edges see their neighbours.
const border = side + 2;

/** Builds one patch: heights, normals, colours and skirts. */
export function buildPatch(request: PatchRequest): PatchData
{
    const start = performance.now();
    const { face, level, x, y } = request;
    const spacing = levelSpacing(level);
    const world = new Float64Array(border * border * 3);
    const up = new Float64Array(border * border * 3);
    const heights = new Float64Array(border * border);
    const direction = [0, 0, 0];
    for (let j = 0; j < border; j++)
    {
        const v = gridCoordinate(level, y * patchQuads + j - 1);
        for (let i = 0; i < border; i++)
        {
            const u = gridCoordinate(level, x * patchQuads + i - 1);
            const [dx = 0, dy = 0, dz = 0] = faceDirection(face, u, v, direction);
            const h = heightAt(dx, dy, dz, spacing);
            const k = j * border + i;
            heights[k] = h;
            up.set(direction, k * 3);
            world.set([dx * (planetRadius + h), dy * (planetRadius + h), dz * (planetRadius + h)], k * 3);
        }
    }

    const centre = ((patchQuads / 2 + 1) * border + patchQuads / 2 + 1) * 3;
    const origin: [number, number, number] = [world[centre] ?? 0, world[centre + 1] ?? 0, world[centre + 2] ?? 0];
    const positions = new Float32Array(patchVertices * 3);
    const normals = new Float32Array(patchVertices * 3);
    const colours = new Float32Array(patchVertices * 3);
    const skirtDepth = spacing + 2;
    const tint = [0, 0, 0];
    let [minHeight, maxHeight, radius] = [Infinity, -Infinity, 0];

    const at = (array: Float64Array, k: number, c: number): number => array[k * 3 + c] ?? 0;
    const put = (target: number, k: number, drop: number): void =>
    {
        for (let c = 0; c < 3; c++)
        {
            positions[target * 3 + c] = at(world, k, c) - at(up, k, c) * drop - (origin[c] ?? 0);
        }
        radius = Math.max(radius, Math.hypot(positions[target * 3] ?? 0, positions[target * 3 + 1] ?? 0, positions[target * 3 + 2] ?? 0));
    };

    for (let j = 0; j < side; j++)
    {
        for (let i = 0; i < side; i++)
        {
            const k = (j + 1) * border + i + 1;
            const target = j * side + i;
            put(target, k, 0);
            // The normal from the neighbours on each side: along a, then along b, crossed.
            const ax = at(world, k + 1, 0) - at(world, k - 1, 0), ay = at(world, k + 1, 1) - at(world, k - 1, 1), az = at(world, k + 1, 2) - at(world, k - 1, 2);
            const bx = at(world, k + border, 0) - at(world, k - border, 0), by = at(world, k + border, 1) - at(world, k - border, 1), bz = at(world, k + border, 2) - at(world, k - border, 2);
            let [nx, ny, nz] = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
            const length = Math.hypot(nx, ny, nz);
            [nx, ny, nz] = [nx / length, ny / length, nz / length];
            normals.set([nx, ny, nz], target * 3);
            const h = heights[k] ?? 0;
            minHeight = Math.min(minHeight, h);
            maxHeight = Math.max(maxHeight, h);
            groundColour(h, 1 - (nx * at(up, k, 0) + ny * at(up, k, 1) + nz * at(up, k, 2)), tint);
            colours.set(tint, target * 3);
        }
    }

    // Skirts: each edge vertex again, dropped straight down, with the edge's normal and colour.
    edges.forEach((edge, e) =>
    {
        edge.forEach((top, n) =>
        {
            const target = side * side + e * side + n;
            const i = top % side, j = Math.floor(top / side);
            put(target, (j + 1) * border + i + 1, skirtDepth);
            normals.copyWithin(target * 3, top * 3, top * 3 + 3);
            colours.copyWithin(target * 3, top * 3, top * 3 + 3);
        });
    });

    return { key: request.key, origin, positions, normals, colours, radius, minHeight, maxHeight, milliseconds: performance.now() - start };
}

// The grid indices along each edge, in order, and whether its skirt winds the other way round to
// face outward: rows j = 0 and j = 32, then columns i = 0 and i = 32.
const edges = [
    Array.from({ length: side }, (_, n) => n),
    Array.from({ length: side }, (_, n) => patchQuads * side + n),
    Array.from({ length: side }, (_, n) => n * side),
    Array.from({ length: side }, (_, n) => n * side + patchQuads),
];
const edgeFlipped = [false, true, true, false];

/** The triangle indices every patch shares, skirts included. */
export function patchIndices(): Uint16Array
{
    const indices: number[] = [];
    for (let j = 0; j < patchQuads; j++)
    {
        for (let i = 0; i < patchQuads; i++)
        {
            const k = j * side + i;
            indices.push(k, k + 1, k + side + 1, k, k + side + 1, k + side);
        }
    }
    edges.forEach((edge, e) =>
    {
        for (let n = 0; n < patchQuads; n++)
        {
            const [t0, t1] = [edge[n] ?? 0, edge[n + 1] ?? 0];
            const [s0, s1] = [side * side + e * side + n, side * side + e * side + n + 1];
            if (edgeFlipped[e]) {indices.push(t0, t1, s0, t1, s1, s0);}
            else {indices.push(t0, s0, t1, t1, s0, s1);}
        }
    });
    return new Uint16Array(indices);
}
