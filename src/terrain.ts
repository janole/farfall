import type { Features } from "./surface.ts";
import { colourLevel, surfaceColour } from "./surface.ts";

// A planet's shape, worked out in 64-bit JS numbers so the worker that builds patches and the
// flight model that stands on the ground agree to the last bit. Nothing here touches three.js or
// the DOM, so it runs in the worker and in Node. Every body with a surface has its own terrain: a
// radius, a seed and a relief that scales its heights. Positions here are relative to the body's
// centre; src/system.ts places the bodies in the world.
//
// Each planet is a cube blown up into a sphere: six faces, each cut into a quadtree of square
// patches of 32 × 32 quads. Grid coordinates are dyadic fractions of a face, so two patches compute
// a shared edge vertex from identical numbers, across faces too. Heights are seeded fractal noise
// on the unit sphere: broad continents, ridged mountains masked by them, and fine detail down to a
// few metres. On top of that each kind of body has its own shapes: craters on the moon, canyons
// and dunes on the desert planet. A patch leaves out the octaves too fine for its vertex spacing,
// so the deepest level is exactly the ground the ship stands on. A body with a sea stands the ship
// on the water: the ground is never below sea level, and the sea floor only colours the water.

/** Quads along a patch's side. */
export const patchQuads = 32;
/** The deepest quadtree level; on a 600 km planet its quads are about 2 m across. */
export const maxLevel = 14;

const side = patchQuads + 1;
/** Vertices in one patch: the grid, then a skirt along each of the four edges. */
export const patchVertices = side * side + 4 * side;
/** Triangles in one patch, skirts included. */
export const patchTriangles = 2 * patchQuads * patchQuads + 4 * 2 * patchQuads;

/** Which shapes and colours a body's ground gets. */
export type SurfaceKind = "earth" | "moon" | "desert";

/** What makes one planet's ground: its radius in metres, its seed, how much its heights are scaled, its kind and look. */
export interface TerrainParams {
    radius: number;
    seed: number;
    relief: number;
    kind: SurfaceKind;
    /** The sea's height above the radius in metres, or null for a body without one. */
    seaLevel: number | null;
    /** The unit spin axis, from which latitude and so the climate are measured. */
    axis: readonly [number, number, number];
}

/** A planet's ground, ready to sample: its parameters and the noise tables its seed gives. */
export interface Terrain extends TerrainParams {
    /** Bounds on the ground's height above the radius, in metres, for culling and bounds. */
    heightRange: { min: number; max: number };
    /** The finest vertex spacing, at which heightAt gives the ground the ship stands on. */
    finestSpacing: number;
    perm: Uint8Array;
    offsets: number[];
}

/** The nominal vertex spacing of a level on a planet of a radius, in metres. */
export function levelSpacing(radius: number, level: number): number
{
    return radius * Math.PI / 2 / 2 ** level / patchQuads;
}

/** The nominal width of a level's patches on a planet of a radius, in metres. */
export function patchSize(radius: number, level: number): number
{
    return levelSpacing(radius, level) * patchQuads;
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

/** A planet's terrain: the same parameters always give the same ground. */
export function makeTerrain(params: TerrainParams): Terrain
{
    const next = random(params.seed);
    const perm = new Uint8Array(512);
    const order = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--)
    {
        const j = Math.floor(next() * (i + 1));
        [order[i], order[j]] = [order[j] ?? 0, order[i] ?? 0];
    }
    for (let i = 0; i < 512; i++) {perm[i] = order[i & 255] ?? 0;}
    const offsets = Array.from({ length: 80 }, () => 1000 * next());
    const low = params.kind === "moon" ? -5000 : params.kind === "desert" ? -4500 : -2500;
    const heightRange = { min: Math.max(low * params.relief, params.seaLevel ?? -Infinity), max: 9500 * params.relief };
    return { ...params, heightRange, finestSpacing: levelSpacing(params.radius, maxLevel), perm, offsets };
}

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
function noise(perm: Uint8Array, x: number, y: number, z: number): number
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
function octaveWeight(radius: number, frequency: number, spacing: number): number
{
    const wavelength = radius / frequency;
    return Math.min(1, Math.max(0, wavelength / spacing - 1));
}

/** The mean of a ridged octave, (1 - |noise|)², measured over many samples. */
const ridgedMean = 0.6316;

// A band's sum, scaled so that its full amplitude would be 1; `ridged` folds each octave into a
// sharp crest. An octave a spacing can't show counts with its mean, so coarse levels keep the
// mountains' bulk and only lose their detail.
function bandSum(terrain: Terrain, band: Band, x: number, y: number, z: number, spacing: number, ridged: boolean): number
{
    let [sum, amplitude, total, frequency] = [0, 1, 0, band.frequency];
    for (let o = 0; o < band.octaves; o++)
    {
        total += amplitude;
        const weight = octaveWeight(terrain.radius, frequency, spacing);
        const mean = ridged ? ridgedMean : 0;
        sum += (1 - weight) * amplitude * mean;
        if (weight > 0)
        {
            const shift = terrain.offsets[band.seed + o] ?? 0;
            const n = noise(terrain.perm, x * frequency + shift, y * frequency - shift, z * frequency + shift * 0.5);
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

/** A cheap hash of a lattice cell and a salt to [0, 1), from the seed's permutation table. */
function cellHash(perm: Uint8Array, x: number, y: number, z: number, salt: number): number
{
    const p = (i: number): number => perm[i & 511] ?? 0;
    return p(p(p(p(x & 255) + (y & 255)) + (z & 255)) + salt) / 256 + p(p(p(z & 255) + (x & 255) + salt) + (y & 255)) / 65_536;
}

const craterOctaves = 12;

// Craters as octaves of a lattice in space: a cell holds one more often the smaller the octave, so
// there are a few broad basins and many small pits. Its centre is kept far enough inside the cell
// that the bowl and rim never reach the next one, so each octave looks up one cell. A bowl a fifth
// as deep as it is wide, a raised rim and a gentle fall-off outside. Returns the height in metres
// and writes the colour's cue: bright fresh ground round the young third, dark floors elsewhere.
function craters(terrain: Terrain, x: number, y: number, z: number, spacing: number, features: Features | undefined): number
{
    let [height, frequency, cue] = [0, 3, 0];
    for (let o = 0; o < craterOctaves; o++, frequency *= 2)
    {
        const weight = octaveWeight(terrain.radius, frequency * 4, spacing);
        // The colour shows a crater a few levels before its shape can, so craters read from afar.
        const seen = octaveWeight(terrain.radius, frequency * 2, spacing);
        if (seen <= 0) {break;}
        const shift = terrain.offsets[32 + o] ?? 0;
        const [px, py, pz] = [x * frequency + shift, y * frequency - shift, z * frequency + shift * 0.7];
        const [cx, cy, cz] = [Math.floor(px), Math.floor(py), Math.floor(pz)];
        const roll = cellHash(terrain.perm, cx, cy, cz, o);
        if (roll > 0.55 + 0.02 * o) {continue;}
        const r = 0.08 + 0.11 * cellHash(terrain.perm, cx, cy, cz, o + 40) ** 2;
        const dx = px - cx - 0.35 - 0.3 * cellHash(terrain.perm, cx, cy, cz, o + 80);
        const dy = py - cy - 0.35 - 0.3 * cellHash(terrain.perm, cx, cy, cz, o + 120);
        const dz = pz - cz - 0.35 - 0.3 * cellHash(terrain.perm, cx, cy, cz, o + 160);
        const d = Math.hypot(dx, dy, dz) / r;
        if (d >= 1.8) {continue;}
        const shape = d < 1 ? 1.25 * smoothstep(0, 1, d) ** 2 - 1 : 0.25 * (1 - smoothstep(1, 1.8, d));
        height += weight * shape * 0.2 * r * terrain.radius / frequency;
        const young = roll < 0.16 + 0.01 * o;
        const mark = young ? (1 - smoothstep(0.9, 1.8, d)) * smoothstep(0.3, 0.9, d) : -(1 - smoothstep(0.4, 0.85, d));
        if (Math.abs(seen * mark) > Math.abs(cue)) {cue = seen * mark;}
    }
    if (features) {features.crater = cue;}
    return height;
}

// Canyons where a noise band crosses zero, cut into the highlands with stepped walls, and dunes in
// the low basins: crests across a wind direction, bent by noise, at two sizes.
function desertShapes(terrain: Terrain, x: number, y: number, z: number, spacing: number, land: number, features: Features | undefined): number
{
    const canyonWeight = octaveWeight(terrain.radius, 40 * 4, spacing);
    const n = bandSum(terrain, canyonBand, x, y, z, spacing, false);
    const cut = 1 - smoothstep(0.02, 0.08, Math.abs(n));
    const plateau = smoothstep(-0.05, 0.15, land);
    const canyon = plateau * (canyonWeight * cut + (1 - canyonWeight) * 0.1);
    let lowland = 1 - smoothstep(-0.15, 0.05, land);
    const warp = noise(terrain.perm, x * 30, y * 30, z * 30);
    const along = (x * 0.48 + y * 0.6 + z * 0.64) * terrain.radius;
    // Dunes stay out of the canyons, and their sharp crests fade in a level early so they don't alias.
    lowland *= 1 - cut * plateau;
    let dunes = 0;
    for (const [wavelength, amplitude] of [[340, 22], [45, 2.5]] as const)
    {
        const weight = octaveWeight(terrain.radius, 3 * terrain.radius / wavelength, spacing);
        if (weight <= 0) {continue;}
        const crest = (1 - Math.abs(Math.sin(Math.PI * along / wavelength + 4 * warp))) ** 1.5;
        dunes += weight * amplitude * (crest - 0.45);
    }
    // The colour sees the canyon at every level, so it shows from orbit as a dark line.
    if (features) {[features.canyon, features.dune] = [plateau * cut, lowland * dunes / 22];}
    return terrain.relief * (lowland * dunes - 1800 * canyon);
}

const canyonBand: Band = { frequency: 9, octaves: 4, gain: 0.45, seed: 48 };

/** The ground's height above the radius at a unit direction, sea floor included, showing only what a vertex spacing can; fills in its features when asked. */
export function terrainHeight(terrain: Terrain, x: number, y: number, z: number, spacing: number, features?: Features): number
{
    const land = bandSum(terrain, continents, x, y, z, spacing, false);
    const highland = smoothstep(0.02, 0.3, land);
    const crest = Math.max(0, bandSum(terrain, ridges, x, y, z, spacing, true) - 0.3) / 0.7;
    const rough = bandSum(terrain, detail, x, y, z, spacing, false);
    let height = terrain.relief * (2200 * land + 7500 * highland * crest * crest + 260 * (0.4 + highland) * rough);
    if (features) {Object.assign(features, { land, crest, crater: 0, canyon: 0, dune: 0 });}
    if (terrain.kind === "moon") {height += craters(terrain, x, y, z, spacing, features);}
    else if (terrain.kind === "desert") {height += desertShapes(terrain, x, y, z, spacing, land, features);}
    return height;
}

/** A planet's ground height above its radius at a unit direction, showing only what a vertex spacing can; on the sea it is the water's surface. */
export function heightAt(terrain: Terrain, x: number, y: number, z: number, spacing: number): number
{
    const height = terrainHeight(terrain, x, y, z, spacing);
    return terrain.seaLevel === null ? height : Math.max(height, terrain.seaLevel);
}

/** A noise field in about [-1, 1] at a unit direction, for climate and colour: a few octaves from a frequency. */
export function fieldAt(terrain: Terrain, x: number, y: number, z: number, frequency: number, salt: number): number
{
    const band: Band = { frequency, octaves: 4, gain: 0.5, seed: 56 + salt };
    return bandSum(terrain, band, x, y, z, 0, false) * 1.6;
}

/** Which patch to build: a body, a face, a level and the patch's column and row on that level. */
export interface PatchRequest {
    key: string;
    /** The body's index in src/system.ts's list of planets. */
    body: number;
    face: number;
    level: number;
    x: number;
    y: number;
}

/** A built patch: vertices relative to its origin, plus the numbers the main thread needs. */
export interface PatchData {
    key: string;
    /** The patch's position relative to its body's centre, in 64-bit metres; vertices are relative to it. */
    origin: [number, number, number];
    positions: Float32Array;
    normals: Float32Array;
    colours: Float32Array;
    /** Each vertex's place in the ground shader's detail noise, which repeats every detailPeriod metres. */
    details: Float32Array;
    /** How deep the water is over each vertex in metres; negative on land and ice. */
    water: Float32Array;
    /** Distance from the origin to the furthest vertex. */
    radius: number;
    minHeight: number;
    maxHeight: number;
    /** How long the build took. */
    milliseconds: number;
}

/** A patch's identity as a string, for maps and messages; patches of different bodies never share one. */
export function patchKey(body: number, face: number, level: number, x: number, y: number): string
{
    return [body, face, level, x, y].join("/");
}

// The grid is worked out with a one-vertex border so normals at the edges see their neighbours.
const border = side + 2;

function slopeOf(gradientA: number, gradientB: number): number
{
    return 1 - 1 / Math.sqrt(1 + gradientA * gradientA + gradientB * gradientB);
}

// The raw ground's rise per metre between a grid point's neighbours on either side, `step` apart
// in the arrays.
function gradient(raw: Float64Array, up: Float64Array, k: number, step: number, radius: number): number
{
    let distance = 0;
    for (let c = 0; c < 3; c++) {distance += ((up[(k + step) * 3 + c] ?? 0) - (up[(k - step) * 3 + c] ?? 0)) ** 2;}
    return ((raw[k + step] ?? 0) - (raw[k - step] ?? 0)) / (Math.sqrt(distance) * radius);
}

/** What a vertex is coloured from: the raw height, the slope and the height function's features. */
interface ColourSample {
    height: number;
    slope: number;
    features: Features;
}

function blankFeatures(): Features
{
    return { land: 0, crest: 0, crater: 0, canyon: 0, dune: 0 };
}

// Below the colour level a patch is coloured from the colour level's grid, worked out over the
// patch's part of it and interpolated, so a point gets the same colour on every deeper level and
// nothing pops close up; finer detail is the ground shader's.
function colourGrid(terrain: Terrain, request: PatchRequest): (i: number, j: number) => ColourSample
{
    const shift = request.level - colourLevel;
    const cells = patchQuads >> shift;
    const width = cells + 3;
    const spacing = levelSpacing(terrain.radius, colourLevel);
    const raw = new Float64Array(width * width);
    const up = new Float64Array(width * width * 3);
    const traits: Features[] = [];
    const direction = [0, 0, 0];
    for (let j = 0; j < width; j++)
    {
        const v = gridCoordinate(colourLevel, request.y * cells + j - 1);
        for (let i = 0; i < width; i++)
        {
            const [dx = 0, dy = 0, dz = 0] = faceDirection(request.face, gridCoordinate(colourLevel, request.x * cells + i - 1), v, direction);
            const features = blankFeatures();
            raw[j * width + i] = terrainHeight(terrain, dx, dy, dz, spacing, features);
            traits[j * width + i] = features;
            up.set(direction, (j * width + i) * 3);
        }
    }
    const slopes = new Float64Array(width * width);
    for (let j = 1; j < width - 1; j++)
    {
        for (let i = 1; i < width - 1; i++)
        {
            const k = j * width + i;
            slopes[k] = slopeOf(gradient(raw, up, k, 1, terrain.radius), gradient(raw, up, k, width, terrain.radius));
        }
    }
    const keys = Object.keys(blankFeatures()) as (keyof Features)[];
    return (i, j) =>
    {
        const [gx, gy] = [i / 2 ** shift, j / 2 ** shift];
        const [ci, cj] = [Math.min(Math.floor(gx), cells - 1), Math.min(Math.floor(gy), cells - 1)];
        const [fx, fy] = [gx - ci, gy - cj];
        const k = (cj + 1) * width + ci + 1;
        const corners = [[k, (1 - fx) * (1 - fy)], [k + 1, fx * (1 - fy)], [k + width, (1 - fx) * fy], [k + width + 1, fx * fy]] as const;
        const sample: ColourSample = { height: 0, slope: 0, features: blankFeatures() };
        for (const [corner, weight] of corners)
        {
            sample.height += weight * (raw[corner] ?? 0);
            sample.slope += weight * (slopes[corner] ?? 0);
            const features = traits[corner] ?? blankFeatures();
            for (const key of keys) {sample.features[key] += weight * features[key];}
        }
        return sample;
    };
}

/** The shader's detail noise repeats every this many metres, so a patch can hand it coordinates small enough for 32-bit floats. */
export const detailPeriod = 4096;

/** A patch's grid with its one-vertex border: world positions, up directions, ground and raw heights, features. */
interface Grid {
    world: Float64Array;
    up: Float64Array;
    heights: Float64Array;
    raw: Float64Array;
    traits: Features[];
}

function sampleGrid(terrain: Terrain, request: PatchRequest, spacing: number): Grid
{
    const { face, level, x, y } = request;
    const planetRadius = terrain.radius;
    const grid: Grid = { world: new Float64Array(border * border * 3), up: new Float64Array(border * border * 3), heights: new Float64Array(border * border), raw: new Float64Array(border * border), traits: [] };
    const direction = [0, 0, 0];
    for (let j = 0; j < border; j++)
    {
        const v = gridCoordinate(level, y * patchQuads + j - 1);
        for (let i = 0; i < border; i++)
        {
            const u = gridCoordinate(level, x * patchQuads + i - 1);
            const [dx = 0, dy = 0, dz = 0] = faceDirection(face, u, v, direction);
            const k = j * border + i;
            const features = blankFeatures();
            const raw = terrainHeight(terrain, dx, dy, dz, spacing, features);
            const h = terrain.seaLevel === null ? raw : Math.max(raw, terrain.seaLevel);
            grid.raw[k] = raw;
            grid.traits[k] = features;
            grid.heights[k] = h;
            grid.up.set(direction, k * 3);
            grid.world.set([dx * (planetRadius + h), dy * (planetRadius + h), dz * (planetRadius + h)], k * 3);
        }
    }
    return grid;
}

/** Builds one patch of a planet: heights, normals, colours, water depths, detail coordinates and skirts. */
export function buildPatch(terrain: Terrain, request: PatchRequest): PatchData
{
    const start = performance.now();
    const { level } = request;
    const planetRadius = terrain.radius;
    const spacing = levelSpacing(planetRadius, level);
    const fine = level > colourLevel ? colourGrid(terrain, request) : null;
    const { world, up, heights, raw, traits } = sampleGrid(terrain, request, spacing);

    const centre = ((patchQuads / 2 + 1) * border + patchQuads / 2 + 1) * 3;
    const origin: [number, number, number] = [world[centre] ?? 0, world[centre + 1] ?? 0, world[centre + 2] ?? 0];
    const wrapped = origin.map(o => o - Math.floor(o / detailPeriod) * detailPeriod);
    const positions = new Float32Array(patchVertices * 3);
    const normals = new Float32Array(patchVertices * 3);
    const colours = new Float32Array(patchVertices * 3);
    const details = new Float32Array(patchVertices * 3);
    const water = new Float32Array(patchVertices);
    const skirtDepth = spacing + 2;
    const tint = [0, 0, 0];
    const here = [0, 0, 0];
    let [minHeight, maxHeight, radius] = [Infinity, -Infinity, 0];

    const at = (array: Float64Array, k: number, c: number): number => array[k * 3 + c] ?? 0;
    const put = (target: number, k: number, drop: number): void =>
    {
        for (let c = 0; c < 3; c++)
        {
            positions[target * 3 + c] = at(world, k, c) - at(up, k, c) * drop - (origin[c] ?? 0);
            details[target * 3 + c] = (wrapped[c] ?? 0) + (positions[target * 3 + c] ?? 0);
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
            const h = heights[k] ?? 0;
            minHeight = Math.min(minHeight, h);
            maxHeight = Math.max(maxHeight, h);
            for (let c = 0; c < 3; c++) {here[c] = at(up, k, c);}
            const sample = fine?.(i, j) ?? {
                height: raw[k] ?? 0,
                slope: slopeOf(gradient(raw, up, k, 1, planetRadius), gradient(raw, up, k, border, planetRadius)),
                features: traits[k] ?? blankFeatures(),
            };
            const depth = surfaceColour(terrain, here, sample.height, sample.slope, sample.features, tint);
            // Open water lies flat, whatever the sea floor under it does.
            if (depth > 0) {[nx, ny, nz] = here as [number, number, number];}
            normals.set([nx, ny, nz], target * 3);
            colours.set(tint, target * 3);
            water[target] = depth;
        }
    }

    // Skirts: each edge vertex again, dropped straight down, with the edge's normal, colour and water.
    edges.forEach((edge, e) =>
    {
        edge.forEach((top, n) =>
        {
            const target = side * side + e * side + n;
            const i = top % side, j = Math.floor(top / side);
            put(target, (j + 1) * border + i + 1, skirtDepth);
            normals.copyWithin(target * 3, top * 3, top * 3 + 3);
            colours.copyWithin(target * 3, top * 3, top * 3 + 3);
            water[target] = water[top] ?? 0;
        });
    });

    return { key: request.key, origin, positions, normals, colours, details, water, radius, minHeight, maxHeight, milliseconds: performance.now() - start };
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
