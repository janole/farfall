import { features } from "./features.ts";
import type { Earthwork, GroundSquare, Groundwork } from "./groundwork.ts";
import { holdGround, levelled, levelSlopes } from "./groundwork.ts";
import type { StoneSet } from "./soil-types.ts";
import { soilFieldsAt } from "./soil-types.ts";
import { standAt } from "./stands.ts";
import { climateAt, colourLevel } from "./surface.ts";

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
// and dunes on the desert planet, crevasses in the ice, lava channels in the basalt. A patch leaves out the octaves too fine for its vertex spacing,
// so the deepest level is exactly the ground the ship stands on. A body with a sea stands the ship
// on the water: the ground is never below sea level, and the sea floor only colours the water.
//
// The ground shader (src/relief.ts) works out the same height function per pixel. A patch hands it
// the bands' sums and the slope from the octaves its vertices show well, and the shader adds the
// rest from the same noise, so the bands and the noise here and there must stay the same.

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
export type SurfaceKind = "earth" | "moon" | "desert" | "ice" | "volcanic" | "gas";

/** What makes one planet's ground: its radius in metres, its seed, how much its heights are scaled, its kind and look. */
export interface TerrainParams {
    radius: number;
    seed: number;
    relief: number;
    kind: SurfaceKind;
    /** The height above the radius in metres of the sea, of ice or lava where the kind has those for water, or null for a body without one. */
    seaLevel: number | null;
    /** The unit spin axis, from which latitude and so the climate are measured. */
    axis: readonly [number, number, number];
    /** Its set of rock types. */
    stones: StoneSet;
}

/** A planet's ground, ready to sample: its parameters and the noise tables its seed gives. */
export interface Terrain extends TerrainParams {
    /** Bounds on the ground's height above the radius, in metres, for culling and bounds. */
    heightRange: { min: number; max: number };
    /** The finest vertex spacing, at which heightAt gives the ground the ship stands on. */
    finestSpacing: number;
    perm: Uint8Array;
    offsets: number[];
    /** What has been dug and filled on top of the noise; null for natural ground. */
    groundwork: Groundwork | null;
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

/** The face a unit direction points at and its coordinates there, in [-1, 1]: faceDirection turned round. */
export function facePlace(x: number, y: number, z: number): { face: number; u: number; v: number }
{
    const face = faceOf(x, y, z);
    const [, a, b] = faces[face] ?? faces[0];
    const [p, q] = [a[0] * x + a[1] * y + a[2] * z, b[0] * x + b[1] * y + b[2] * z];
    const [p2, q2] = [p * p, q * q];
    const apart = 2 * (p2 - q2);
    const root = Math.sqrt(Math.max(0, (apart + 3) ** 2 - 24 * p2));
    return { face, u: p * Math.sqrt(12 / (3 + apart + root)), v: q * Math.sqrt(12 / (3 - apart + root)) };
}

/** The square of a level that a unit direction lies in. */
export function squareAt(x: number, y: number, z: number, level: number): GroundSquare
{
    const { face, u, v } = facePlace(x, y, z);
    const cells = 2 ** level;
    const cell = (along: number): number => Math.min(cells - 1, Math.max(0, Math.floor((along + 1) / 2 * cells)));
    return { face, level, x: cell(u), y: cell(v) };
}

// The face a direction points at.
function faceOf(x: number, y: number, z: number): number
{
    let [face, facing] = [0, -Infinity];
    faces.forEach(([n], f) =>
    {
        const along = n[0] * x + n[1] * y + n[2] * z;
        if (along > facing) {[face, facing] = [f, along];}
    });
    return face;
}

/** A face coordinate in [-1, 1] for grid line `line` of a level, counted across the whole face. */
export function gridCoordinate(level: number, line: number): number
{
    return -1 + 2 * line / (patchQuads * 2 ** level);
}

/** A stream of random numbers in [0, 1) from a 32-bit seed. */
export function random(seed: number): () => number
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
    // A seeded permutation table for gradient noise, and a random offset per octave so the octaves
    // don't line up at the origin.
    const next = random(params.seed);
    const perm = new Uint8Array(512);
    const order = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--)
    {
        const j = Math.floor(next() * (i + 1));
        [order[i], order[j]] = [order[j] ?? 0, order[i] ?? 0];
    }
    for (let i = 0; i < 512; i++) {perm[i] = order[i & 255] ?? 0;}
    const offsets = Array.from({ length: 100 }, () => 1000 * next());
    const low = params.kind === "moon" ? -5000 : -2700 - (rifts[params.kind]?.depth ?? 0);
    const heightRange = params.kind === "gas" ? { min: 0, max: 0 } : { min: Math.max(low * params.relief, params.seaLevel ?? -Infinity), max: 9500 * params.relief };
    return { ...params, heightRange, finestSpacing: levelSpacing(params.radius, maxLevel), perm, offsets, groundwork: null };
}

function fade(t: number): number
{
    return t * t * t * (t * (t * 6 - 15) + 10);
}

function fadeSlope(t: number): number
{
    return 30 * t * t * (t - 1) * (t - 1);
}

/** The noise's gradient direction for a hash, dotted with a vector. */
export function grad(hash: number, x: number, y: number, z: number): number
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

// The noise's gradient at the last point noiseSlope was asked for.
const noiseGradient = new Float64Array(3);
// The gradient vectors of the sixteen hashes, three numbers each.
const gradients = Float64Array.from({ length: 48 }, (_, i) => grad(Math.floor(i / 3), i % 3 === 0 ? 1 : 0, i % 3 === 1 ? 1 : 0, i % 3 === 2 ? 1 : 0));

// The same noise to the last bit, which also leaves its gradient in noiseGradient. Written out in
// full, as it is most of the worker's time.
function noiseSlope(perm: Uint8Array, x: number, y: number, z: number): number
{
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const X = fx & 255, Y = fy & 255, Z = fz & 255;
    x -= fx;
    y -= fy;
    z -= fz;
    const u = fade(x), v = fade(y), w = fade(z);
    const p = (i: number): number => perm[i] ?? 0;
    const A = p(X) + Y, AA = p(A) + Z, AB = p(A + 1) + Z;
    const B = p(X + 1) + Y, BA = p(B) + Z, BB = p(B + 1) + Z;
    const ha = p(AA), hb = p(BA), hc = p(AB), hd = p(BB), he = p(AA + 1), hf = p(BA + 1), hg = p(AB + 1), hh = p(BB + 1);
    const a = grad(ha, x, y, z), b = grad(hb, x - 1, y, z), c = grad(hc, x, y - 1, z), d = grad(hd, x - 1, y - 1, z);
    const e = grad(he, x, y, z - 1), f = grad(hf, x - 1, y, z - 1), g = grad(hg, x, y - 1, z - 1), h = grad(hh, x - 1, y - 1, z - 1);
    const at = (hash: number, axis: number): number => gradients[(hash & 15) * 3 + axis] ?? 0;
    const blend = (axis: number): number => lerp(
        lerp(lerp(at(ha, axis), at(hb, axis), u), lerp(at(hc, axis), at(hd, axis), u), v),
        lerp(lerp(at(he, axis), at(hf, axis), u), lerp(at(hg, axis), at(hh, axis), u), v),
        w,
    );
    noiseGradient[0] = blend(0) + fadeSlope(x) * lerp(lerp(b - a, d - c, v), lerp(f - e, h - g, v), w);
    noiseGradient[1] = blend(1) + fadeSlope(y) * lerp(lerp(c - a, d - b, u), lerp(g - e, h - f, u), w);
    noiseGradient[2] = blend(2) + fadeSlope(z) * lerp(lerp(e - a, f - b, u), lerp(g - c, h - d, u), v);
    return lerp(lerp(lerp(a, b, u), lerp(c, d, u), v), lerp(lerp(e, f, u), lerp(g, h, u), v), w);
}

/** One band of octaves: its first frequency on the unit sphere, its octave count and gain. */
export interface Band {
    frequency: number;
    octaves: number;
    gain: number;
    /** Index of its first octave's offset. */
    seed: number;
}

/** Broad continents and seas. */
export const continents: Band = { frequency: 1.1, octaves: 5, gain: 0.5, seed: 0 };
/** Mountains, each octave folded into a crest. */
export const ridges: Band = { frequency: 6, octaves: 8, gain: 0.62, seed: 8 };
/** Bends the mountain ranges: each axis of the ridge band's lookup is shifted by a noise of this frequency, times `amount` on the unit sphere. */
export const ridgeWarp = { frequency: 3, amount: 0.045, seed: 72 } as const;
/** Hills down to a wavelength of about 3.7 m on the home planet, twice the deepest level's spacing. */
export const detail: Band = { frequency: 40, octaves: 13, gain: 0.6, seed: 16 };
/** The detail band's octaves that colour the ground, down to a wavelength of 59 m on the home planet; finer ones only shape it. */
export const colourOctaves = 9;

// How much of an octave a vertex spacing can show: all of it at a wavelength of two spacings or
// more, none at one spacing, so octaves fade in as the levels deepen instead of aliasing.
function octaveWeight(radius: number, frequency: number, spacing: number): number
{
    const wavelength = radius / frequency;
    return Math.min(1, Math.max(0, wavelength / spacing - 1));
}

/**
 * How many spacings to a wavelength a patch's vertices need before they carry any of an octave for
 * shading; they carry all of it at twice as many, and the ground shader adds the rest per pixel. A
 * ridged octave has creases, which vertices blur unless it is much broader than they are apart, and
 * the home planet's tall ranges show the blur as teeth along their crests unless it is broader still.
 */
const carriedFrom = { smooth: 4, ridged: 16, peaks: 32 } as const;

/** carriedFrom's spacings for a body's ridged or smooth bands. */
export function carriedSpacings({ kind }: Terrain, ridged: boolean): number
{
    if (!ridged) {return carriedFrom.smooth;}
    return kind === "earth" ? carriedFrom.peaks : carriedFrom.ridged;
}
/** The octaves of the ridges shaded everywhere; finer ones only where the land is high enough for mountains, as they shape nothing elsewhere. */
export const broadOctaves = 3;
/** Where on the continent band the finer ridges come in: wholly before the mountains do. */
export const ridgeLand = [-0.03, 0.02] as const;
/** A crater octave is shaded by the vertices from this many spacings to a cell on, where even a rim spans several vertices, and per pixel before that. */
export const craterSpacings = 50;

/** The mean of a ridged octave, (1 - |noise|)², measured over many samples. */
export const ridgedMean = 0.6316;

/** A band as the shading sees it at a point. */
interface BandShade {
    sum: number;
    /** The sum's gradient on the unit sphere. */
    slope: Float64Array;
    /** The gradient of the octaves too fine to colour the ground. */
    fine: Float64Array;
}

/** The shading spacing to collect a band for, how many octaves colour the ground, how much the fine ones count, and where to put it. */
interface ShadeRequest {
    spacing: number;
    octaves: number;
    fine: number;
    out: BandShade;
}

// A band's sum, scaled so that its full amplitude would be 1; `ridged` folds each octave into a
// sharp crest. An octave a spacing can't show counts with its mean, so coarse levels keep the
// mountains' bulk and only lose their detail. `shade` also collects the band for shading, from the
// same noise. `eroded` wears the octaves after the broad ones down where the broad ones are low
// (see ridgeErosion); it needs the broad octaves on every level, so the wear is the same on all.
function bandSum(terrain: Terrain, band: Band, x: number, y: number, z: number, spacing: number, ridged: boolean, shade?: ShadeRequest, eroded = false): number
{
    let [sum, amplitude, total, frequency, shaded, undamped, damp] = [0, 1, 0, band.frequency, 0, 0, 1];
    const mean = ridged ? ridgedMean : 0;
    shade?.out.slope.fill(0);
    shade?.out.fine.fill(0);
    wearSlope.fill(0);
    wornBroad = 0;
    for (let o = 0; o < band.octaves; o++)
    {
        if (eroded && o === broadOctaves) {damp = wear(total);}
        total += amplitude;
        const broad = o < broadOctaves;
        const height = broad ? amplitude : amplitude * damp;
        const weight = octaveWeight(terrain.radius, frequency, spacing);
        const wears = eroded && broad;
        sum += (1 - weight) * height * mean;
        let carried = 0;
        let value = mean;
        if (weight > 0 || wears)
        {
            const colours = shade !== undefined && o < shade.octaves && weight > 0;
            if (colours) {carried = octaveWeight(terrain.radius, frequency, carriedSpacings(terrain, ridged) * shade.spacing) * (broad ? 1 : shade.fine);}
            const steepens = colours ? carried : shade ? weight : 0;
            const shift = terrain.offsets[band.seed + o] ?? 0;
            const n = (steepens > 0 || wears && shade ? noiseSlope : noise)(terrain.perm, x * frequency + shift, y * frequency - shift, z * frequency + shift * 0.5);
            const fold = ridged ? -2 * (1 - Math.abs(n)) * Math.sign(n) : 1;
            if (wears)
            {
                // The wear goes by the broad octaves in full, whatever the spacing shows of them.
                value = ridged ? (1 - Math.abs(n)) ** 2 : n;
                wornBroad += amplitude * value;
                if (shade) {for (let c = 0; c < 3; c++) {wearSlope[c] = (wearSlope[c] ?? 0) + amplitude * frequency * fold * (noiseGradient[c] ?? 0);}}
            }
            if (weight > 0)
            {
                value = ridged ? (1 - Math.abs(n)) ** 2 : n;
                sum += weight * height * value;
                if (shade && steepens > 0)
                {
                    const steep = height * frequency * steepens * fold;
                    const target = colours ? shade.out.slope : shade.out.fine;
                    for (let c = 0; c < 3; c++) {target[c] = (target[c] ?? 0) + steep * (noiseGradient[c] ?? 0);}
                }
            }
            else {value = mean;}
        }
        shaded += height * (carried * value + (1 - carried) * mean);
        if (!broad) {undamped += amplitude * (carried * value + (1 - carried) * mean);}
        amplitude *= band.gain;
        frequency *= 2;
    }
    if (eroded) {lastWear = damp;}
    if (shade)
    {
        shade.out.sum = shaded / total;
        for (let c = 0; c < 3; c++)
        {
            // The wear changes across the ground too, which steepens the finer octaves' share.
            shade.out.slope[c] = ((shade.out.slope[c] ?? 0) + undamped * (wearSlope[c] ?? 0)) / total;
            shade.out.fine[c] = (shade.out.fine[c] ?? 0) / total;
        }
    }
    return sum / total;
}

/** Where the broad ridges are low the finer ones are worn down to `least` of their height, so crests are rugged and valleys smooth; they keep it all from `from` on. */
export const ridgeErosion = { least: 0.2, from: [0.45, 0.85] } as const;

// The broad octaves' sum as bandSum adds it up, before they are scaled to a whole band.
let wornBroad = 0;
// Scratch for the wear's gradient: first the broad octaves', then the wear's own.
const wearSlope = new Float64Array(3);
/** How much of the finer ridges the wear left at the last point bandSum wore. */
let lastWear = 1;

// The wear from the broad octaves' sum, turning wearSlope from the sum's gradient into the wear's.
function wear(broadTotal: number): number
{
    const [low, high] = ridgeErosion.from;
    const t = Math.min(1, Math.max(0, (wornBroad / broadTotal - low) / (high - low)));
    const rise = (1 - ridgeErosion.least) * 6 * t * (1 - t) / (high - low) / broadTotal;
    for (let c = 0; c < 3; c++) {wearSlope[c] = rise * (wearSlope[c] ?? 0);}
    return ridgeErosion.least + (1 - ridgeErosion.least) * t * t * (3 - 2 * t);
}

/** The usual smooth step from 0 at one edge to 1 at the other. */
export function smoothstep(edge0: number, edge1: number, x: number): number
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

/** The craters' octaves, from three cells along the unit sphere's radius. */
export const craterOctaves = 12;

// Craters as octaves of a lattice in space: a cell holds one more often the smaller the octave, so
// there are a few broad basins and many small pits. Its centre is kept far enough inside the cell
// that the bowl and rim never reach the next one, so each octave looks up one cell. A bowl a fifth
// as deep as it is wide, a raised rim and a gentle fall-off outside. Returns the height in metres;
// the ground shader finds the same craters per pixel and shades and colours them.
function craters(terrain: Terrain, x: number, y: number, z: number, spacing: number, shade: Shade | undefined): number
{
    let [height, frequency] = [0, 3];
    if (shade) {shade.shape = 0;}
    for (let o = 0; o < craterOctaves; o++, frequency *= 2)
    {
        const weight = octaveWeight(terrain.radius, frequency * 4, spacing);
        if (weight <= 0) {break;}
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
        if (shade && terrain.radius / frequency >= craterSpacings * spacing) {shadeCrater(terrain, shade, o, roll, r, [dx, dy, dz], [cx, cy, cz]);}
        if (d >= 1.8) {continue;}
        const shape = d < 1 ? 1.25 * smoothstep(0, 1, d) ** 2 - 1 : 0.25 * (1 - smoothstep(1, 1.8, d));
        height += weight * shape * 0.2 * r * terrain.radius / frequency;
    }
    return height;
}

/** Craters of the first few octaves throw rays. */
export const rayedOctaves = 4;

// One crater's slope and its cue for the colour, as src/relief.ts works them out per pixel: bright
// ground thrown out by the young third, in rays round the broad ones, and dark floors elsewhere.
function shadeCrater(terrain: Terrain, shade: Shade, octave: number, roll: number, r: number, away: readonly [number, number, number], cell: readonly [number, number, number]): void
{
    const reach = Math.max(1e-5, Math.hypot(...away));
    const [d, edge] = [reach / r, 0.345 / r];
    if (d >= edge) {return;}
    const bearing = away.map(c => c / reach) as [number, number, number];
    const t = Math.min(1, Math.max(0, (d - 1) / 0.8));
    const steep = d < 1 ? 15 * smoothstep(0, 1, d) * d * (1 - d) : -0.25 * 6 / 0.8 * t * (1 - t);
    for (let c = 0; c < 3; c++) {shade.shapeSlope[c] = (shade.shapeSlope[c] ?? 0) + 0.2 * steep * (bearing[c] ?? 0);}
    let mark = smoothstep(0.4, 0.85, d) - 1;
    const young = 0.16 + 0.01 * octave;
    if (roll < young)
    {
        let blanket = (1 - smoothstep(0.9, edge, d)) ** 2;
        if (octave < rayedOctaves)
        {
            const at = (scale: number): number => noise(terrain.perm, bearing[0] * scale + cell[0], bearing[1] * scale + cell[1], bearing[2] * scale + cell[2]);
            blanket *= lerp(smoothstep(-0.5, 0.6, at(3.7) + 0.6 * at(9.1)), 1, 1 - smoothstep(1, 1.8, d));
        }
        const fresh = 1 - smoothstep(0.02, young, roll);
        mark = blanket * (0.7 * smoothstep(0.2, 1, d) + 0.3) * (0.75 * fresh + 0.15);
    }
    if (Math.abs(mark) > Math.abs(shade.shape)) {shade.shape = mark;}
}

// Rifts where a noise band crosses zero, cut into the ground the band of continents allows: a flat
// floor between two walls. Leaves how deep in one the point is, 0 to 1, in riftCut and returns the
// height in metres before the relief; the ground shader shades and colours the same shapes per pixel.
function cutRift(terrain: Terrain, { band, floor, rim, depth, land: [none, full], weight, mean, level }: Rift, x: number, y: number, z: number, spacing: number, land: number, shade: Shade | undefined): number
{
    const shown = octaveWeight(terrain.radius, weight, spacing);
    const carried = shade && spacing <= levelSpacing(terrain.radius, level);
    const n = bandSum(terrain, band, x, y, z, spacing, false, carried ? { spacing: 0, octaves: Infinity, fine: 1, out: rift } : undefined);
    const cut = 1 - smoothstep(floor, rim, Math.abs(n));
    const share = smoothstep(none, full, land);
    riftCut = share * cut;
    if (shade) {shade.shape = carried ? riftCut : 0;}
    if (carried)
    {
        const wall = depth * terrain.relief / terrain.radius * share * smoothRise(floor, rim, Math.abs(n)) * Math.sign(n);
        for (let c = 0; c < 3; c++) {shade.shapeSlope[c] = wall * (rift.slope[c] ?? 0);}
    }
    return -depth * share * (shown * cut + (1 - shown) * mean);
}

/** How deep in a rift the last point cutRift was asked for is. */
let riftCut = 0;

/** How deep in a canyon, a crevasse or a lava channel a unit direction is, 0 to 1. */
export function riftAt(terrain: Terrain, x: number, y: number, z: number): number
{
    const cuts = rifts[terrain.kind];
    if (!cuts) {return 0;}
    cutRift(terrain, cuts, x, y, z, terrain.finestSpacing, bandSum(terrain, continents, x, y, z, terrain.finestSpacing, false), undefined);
    return riftCut;
}

// Dunes in the low basins, in metres before the relief: crests across a wind direction, bent by
// noise, at two sizes.
function duneHeight(terrain: Terrain, x: number, y: number, z: number, spacing: number, land: number): number
{
    let lowland = 1 - smoothstep(-0.15, 0.05, land);
    const warp = noise(terrain.perm, x * 30, y * 30, z * 30);
    const along = (x * wind[0] + y * wind[1] + z * wind[2]) * terrain.radius;
    // Dunes stay out of the canyons, and their sharp crests fade in a level early so they don't alias.
    lowland *= 1 - riftCut;
    let dunes = 0;
    for (const [wavelength, amplitude] of duneSizes)
    {
        const weight = octaveWeight(terrain.radius, 3 * terrain.radius / wavelength, spacing);
        if (weight <= 0) {continue;}
        const crest = (1 - Math.abs(Math.sin(Math.PI * along / wavelength + 4 * warp))) ** 1.5;
        dunes += weight * amplitude * (crest - 0.45);
    }
    return lowland * dunes;
}

const rift: BandShade = { sum: 0, slope: new Float64Array(3), fine: new Float64Array(3) };

/** How a kind of body is cut open where a noise band crosses zero. */
export interface Rift {
    band: Band;
    /** How far from zero the band is at the edge of the floor and at the rim. */
    floor: number;
    rim: number;
    /** Metres from the rim to the floor, before the relief. */
    depth: number;
    /** The continent band where the rifts begin and where they have their whole depth. */
    land: readonly [number, number];
    /** The frequency whose waves are as broad as a rift, which a vertex spacing shows as it would an octave, and the mean cut where it can't. */
    weight: number;
    mean: number;
    /** The level from which the vertices carry the walls' shading, as they are several vertices across. */
    level: number;
}

const riftBand: Band = { frequency: 9, octaves: 4, gain: 0.45, seed: 48 };
/** The desert planet's canyons in the highlands, the ice's narrow crevasses and the basalt's lava channels. */
export const rifts: Partial<Record<SurfaceKind, Rift>> = {
    desert: { band: riftBand, floor: 0.02, rim: 0.08, depth: 1800, land: [-0.05, 0.15], weight: 160, mean: 0.1, level: 6 },
    ice: { band: { ...riftBand, frequency: 15 }, floor: 0.002, rim: 0.013, depth: 900, land: [0.02, 0.2], weight: 1200, mean: 0.02, level: 9 },
    volcanic: { band: riftBand, floor: 0.012, rim: 0.032, depth: 420, land: [-0.12, 0.1], weight: 400, mean: 0.04, level: 8 },
};
/** The direction across the dunes' crests. */
export const wind = [0.48, 0.6, 0.64] as const;
/** Each size of dune: wavelength and height in metres. */
export const duneSizes = [[340, 22], [45, 2.5]] as const;

/** A point as a patch's shading sees it: the bands, and the body's own shapes (craters, canyons) as far as the vertices carry them. */
interface Shade {
    spacing: number;
    /** The shapes' slope in metres per metre. */
    shapeSlope: Float64Array;
    /** The strongest carried crater's cue for the colour, bright above 0 and dark below, or how deep in a canyon. */
    shape: number;
    land: BandShade;
    ridge: BandShade;
    rough: BandShade;
}

function makeShade(spacing: number): Shade
{
    const band = (): BandShade => ({ sum: 0, slope: new Float64Array(3), fine: new Float64Array(3) });
    return { spacing, shapeSlope: new Float64Array(3), shape: 0, land: band(), ridge: band(), rough: band() };
}

/** The ground's height above the radius from its bands, before the body's own shapes. */
function bandHeight(terrain: Terrain, land: number, ridge: number, rough: number): number
{
    const highland = smoothstep(0.02, 0.3, land);
    const crest = Math.max(0, ridge - 0.3) / 0.7;
    return terrain.relief * (2200 * land + 7500 * highland * crest * crest + 260 * (0.4 + highland) * rough);
}

/**
 * The ridge band's warp at a unit direction, written into `out`; with `jacobian`, also its
 * derivatives, row k holding the gradient of out[k]. The warp is broad enough for every level's
 * vertices, so the ground shader takes it from them.
 */
export function warpAt(terrain: Terrain, x: number, y: number, z: number, out: number[], jacobian?: Float64Array): number[]
{
    const { frequency, amount, seed } = ridgeWarp;
    for (let k = 0; k < 3; k++)
    {
        const shift = terrain.offsets[seed + k] ?? 0;
        const [px, py, pz] = [x * frequency + shift, y * frequency - shift, z * frequency + shift * 0.5];
        out[k] = amount * (jacobian ? noiseSlope : noise)(terrain.perm, px, py, pz);
        if (jacobian) {for (let c = 0; c < 3; c++) {jacobian[k * 3 + c] = amount * frequency * (noiseGradient[c] ?? 0);}}
    }
    return out;
}

const warped = [0, 0, 0];
const warpSlope = new Float64Array(9);

// Turns a slope taken at the warped point into one on the unit sphere, by the chain rule.
function unwarp(slope: Float64Array): void
{
    const [a = 0, b = 0, c = 0] = slope;
    for (let n = 0; n < 3; n++) {slope[n] = (slope[n] ?? 0) + a * (warpSlope[n] ?? 0) + b * (warpSlope[3 + n] ?? 0) + c * (warpSlope[6 + n] ?? 0);}
}

/**
 * Lakes in basins above the sea, on a body with one of water: at most one in a cell of a grid laid
 * over each cube face, `perFace` cells along its side, in `share` of the cells.
 */
export const lakeCells = { perFace: 64, share: 0.6, seed: 75 } as const;

/** One lake: its face, its centre and radius in that face's flat coordinates, and its water level and depth in metres. */
interface Lake {
    face: number;
    centre: readonly [number, number];
    radius: number;
    level: number;
    depth: number;
}

// Each lake's level takes a dozen heights to find, so the cells seen lately are kept.
const lakes = new Map<string, Lake | null>();

function lakeIn(terrain: Terrain, face: number, i: number, j: number): Lake | null
{
    const key = [terrain.seed, face, i, j].join("/");
    let lake = lakes.get(key);
    if (lake !== undefined) {return lake;}
    if (lakes.size > 4096) {lakes.clear();}
    lake = findLake(terrain, face, i, j);
    lakes.set(key, lake);
    return lake;
}

// The unit direction through flat coordinates u, v of a face, as a cube is projected onto its sphere.
function flatDirection(face: number, u: number, v: number): [number, number, number]
{
    const [n, a, b] = faces[face] ?? faces[0];
    const [x, y, z] = [n[0] + u * a[0] + v * b[0], n[1] + u * a[1] + v * b[1], n[2] + u * a[2] + v * b[2]];
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length];
}

// A lake fills its basin up to where it would spill over: the lowest of a ring of heights round it,
// measured coarsely enough to be the same from every level. Too low, it would join the sea; on a
// slope it would cut a pit into the hillside, so neither gets one.
function findLake(terrain: Terrain, face: number, i: number, j: number): Lake | null
{
    const { perFace, share, seed } = lakeCells;
    const hash = (salt: number): number => cellHash(terrain.perm, i, j, face, salt);
    if (hash(seed) > share) {return null;}
    const cell = 2 / perFace;
    const radius = (0.06 + 0.08 * hash(seed + 1)) * cell;
    const centre = [-1 + (i + 0.3 + 0.4 * hash(seed + 2)) * cell, -1 + (j + 0.3 + 0.4 * hash(seed + 3)) * cell] as const;
    const [cu, cv] = centre;
    // How far the face's flat coordinates are stretched on the sphere there, to measure in metres.
    const stretch = 1 + cu * cu + cv * cv;
    const metres = radius / stretch * terrain.radius;
    const middle = landHeight(terrain, ...flatDirection(face, cu, cv), metres);
    let level = Infinity;
    for (let k = 0; k < 12; k++)
    {
        const angle = k * Math.PI / 6;
        level = Math.min(level, landHeight(terrain, ...flatDirection(face, cu + 1.3 * radius * Math.cos(angle), cv + 1.3 * radius * Math.sin(angle)), metres));
    }
    if (level < (terrain.seaLevel ?? 0) + 10 || middle > level + 0.15 * metres) {return null;}
    return { face, centre, radius, level, depth: 0.03 * metres };
}

/** Where the lake round the last point terrainHeight was asked for stands: its lake or null, how far from its centre in radii, how much of it the spacing shows, and the water's level there. */
const nearLake = { lake: null as Lake | null, distance: 0, seen: 0, level: 0 };
/** The gradient of nearLake.distance on the unit sphere, when shading. */
const lakeGradient = [0, 0, 0];

// Finds the lake round a point, if any, into nearLake; the distance's gradient too when asked.
function findNearLake(terrain: Terrain, x: number, y: number, z: number, spacing: number, gradient: boolean): void
{
    nearLake.lake = null;
    nearLake.level = terrain.seaLevel ?? 0;
    if (terrain.kind !== "earth" || terrain.seaLevel === null) {return;}
    // The face the point lies on, and its flat coordinates there.
    const face = faceOf(x, y, z);
    const [n, a, b] = faces[face] ?? faces[0];
    const facing = n[0] * x + n[1] * y + n[2] * z;
    const u = (a[0] * x + a[1] * y + a[2] * z) / facing;
    const v = (b[0] * x + b[1] * y + b[2] * z) / facing;
    const { perFace } = lakeCells;
    const lake = lakeIn(terrain, face, Math.floor((u + 1) / 2 * perFace), Math.floor((v + 1) / 2 * perFace));
    if (!lake) {return;}
    const [du, dv] = [u - lake.centre[0], v - lake.centre[1]];
    const reach = Math.max(1e-12, Math.hypot(du, dv));
    const distance = reach / lake.radius;
    // A lake shows once the vertices are a quarter of its radius apart, wholly at an eighth.
    const seen = Math.min(1, Math.max(0, lake.radius / (1 + u * u + v * v) * terrain.radius / spacing / 4 - 1));
    if (distance >= 1.8 || seen <= 0) {return;}
    Object.assign(nearLake, { lake, distance, seen, level: distance < lakeShore ? lake.level : nearLake.level });
    if (!gradient) {return;}
    // The flat coordinates' gradients on the sphere, (a - u n) / (p · n) and the same for v.
    for (let c = 0; c < 3; c++) {lakeGradient[c] = (du * ((a[c] ?? 0) - u * (n[c] ?? 0)) + dv * ((b[c] ?? 0) - v * (n[c] ?? 0))) / (facing * reach * lake.radius);}
}

/** How far a unit direction is from the middle of the lake it is near, in that lake's radii; Infinity away from any. */
export function lakeDistance(terrain: Terrain, x: number, y: number, z: number): number
{
    findNearLake(terrain, x, y, z, terrain.finestSpacing, false);
    return nearLake.lake ? nearLake.distance : Infinity;
}

/** Out to this many radii the water stands at a lake's level; the ground round it is lifted clear of it from 1.2 to 1.8. */
const lakeShore = 1.6;

// The ground with nearLake's basin: blended into a bowl under the water in the middle, and lifted
// just clear of the water round it, so the water stays in where the rim has a gap.
function lakeShape(height: number): number
{
    const { lake, distance: d, seen } = nearLake;
    if (!lake) {return height;}
    const bowl = lake.level - lake.depth * (1 - d * d);
    const inner = height + seen * (1 - smoothstep(0.7, 1.3, d)) * (bowl - height);
    return inner + seen * smoothstep(1.2, 1.4, d) * (1 - smoothstep(1.7, 1.8, d)) * Math.max(0, lake.level + 1 - inner);
}

/** How fast smoothstep rises at x. */
export function smoothRise(edge0: number, edge1: number, x: number): number
{
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return 6 * t * (1 - t) / (edge1 - edge0);
}

// lakeShape's slope in metres per metre, from the ground's before it, and the share left of the fine slope.
function lakeSlope(terrain: Terrain, height: number, slope: number[], fine: number[]): void
{
    const { lake, distance: d, seen } = nearLake;
    if (!lake) {return;}
    const bowl = lake.level - lake.depth * (1 - d * d);
    const blend = seen * (1 - smoothstep(0.7, 1.3, d));
    const inner = height + blend * (bowl - height);
    let keep = 1 - blend;
    let byDistance = blend * 2 * lake.depth * d - (bowl - height) * seen * smoothRise(0.7, 1.3, d);
    const gap = lake.level + 1 - inner;
    if (gap > 0)
    {
        const [rise, fall] = [smoothstep(1.2, 1.4, d), 1 - smoothstep(1.7, 1.8, d)];
        const lift = seen * rise * fall;
        byDistance = (1 - lift) * byDistance + gap * seen * (smoothRise(1.2, 1.4, d) * fall - rise * smoothRise(1.7, 1.8, d));
        keep *= 1 - lift;
    }
    for (let c = 0; c < 3; c++)
    {
        slope[c] = keep * (slope[c] ?? 0) + byDistance * (lakeGradient[c] ?? 0) / terrain.radius;
        fine[c] = keep * (fine[c] ?? 0);
    }
}

const untouched: readonly Earthwork[] = [];
/** The noise's own height at the last point terrainHeight was asked for, before earthworks and lakes. */
let naturalHeight = 0;

/**
 * The ground's height above the radius at a unit direction, sea floor and lakes included, showing
 * only what a vertex spacing can; collects the bands for shading when asked. `works` are the
 * earthworks that may reach the point, looked up unless a patch has them already.
 */
export function terrainHeight(terrain: Terrain, x: number, y: number, z: number, spacing: number, shade?: Shade, works?: readonly Earthwork[]): number
{
    if (terrain.kind === "gas") {return 0;}
    // Both first, as working out new earthworks or a new lake asks for other heights.
    works ??= terrain.groundwork?.worksIn(squareAt(x, y, z, maxLevel), spacing) ?? untouched;
    findNearLake(terrain, x, y, z, spacing, shade !== undefined);
    naturalHeight = landHeight(terrain, x, y, z, spacing, shade);
    holdGround(works, x, y, z, spacing);
    // Lakes come last, so earthworks can't open a rim and let the water out.
    return lakeShape(levelled(naturalHeight));
}

/** The natural ground's height above the radius, before earthworks and lakes. */
export function landHeight(terrain: Terrain, x: number, y: number, z: number, spacing: number, shade?: Shade): number
{
    const collect = (out: BandShade | undefined, octaves = Infinity, fine = 1): ShadeRequest | undefined => shade && out ? { spacing: shade.spacing, octaves, fine, out } : undefined;
    const land = bandSum(terrain, continents, x, y, z, spacing, false, collect(shade?.land));
    warpAt(terrain, x, y, z, warped, shade ? warpSlope : undefined);
    const [wx = 0, wy = 0, wz = 0] = warped;
    const q = [x + wx, y + wy, z + wz] as const;
    const ridge = bandSum(terrain, ridges, ...q, spacing, true, collect(shade?.ridge, Infinity, smoothstep(...ridgeLand, land)), true);
    if (shade)
    {
        unwarp(shade.ridge.slope);
        unwarp(shade.ridge.fine);
    }
    const rough = bandSum(terrain, detail, x, y, z, spacing, false, collect(shade?.rough, colourOctaves));
    let height = bandHeight(terrain, land, ridge, rough);
    shade?.shapeSlope.fill(0);
    if (terrain.kind === "moon") {height += craters(terrain, x, y, z, spacing, shade);}
    const cuts = rifts[terrain.kind];
    if (cuts) {height += terrain.relief * cutRift(terrain, cuts, x, y, z, spacing, land, shade);}
    if (terrain.kind === "desert") {height += terrain.relief * duneHeight(terrain, x, y, z, spacing, land);}
    return height;
}

/** A planet's ground height above its radius at a unit direction, showing only what a vertex spacing can; on the sea or a lake it is the water's surface. */
export function heightAt(terrain: Terrain, x: number, y: number, z: number, spacing: number): number
{
    const height = terrainHeight(terrain, x, y, z, spacing);
    return terrain.seaLevel === null ? height : Math.max(height, nearLake.level);
}

/** The surface at a point: its height above the radius as heightAt gives it, and how deep the water over the floor is, negative on land. */
export interface SurfaceSample {
    height: number;
    depth: number;
}

/** heightAt together with the water's depth there; `works` as terrainHeight takes them. */
export function surfaceAt(terrain: Terrain, x: number, y: number, z: number, spacing: number, works?: readonly Earthwork[]): SurfaceSample
{
    const floor = terrainHeight(terrain, x, y, z, spacing, undefined, works);
    if (terrain.seaLevel === null) {return { height: floor, depth: -Infinity };}
    return { height: Math.max(floor, nearLake.level), depth: nearLake.level - floor };
}

/** A noise field in about [-1, 1] at a unit direction, for climate and colour: a few octaves from a frequency, each `gain` of the one before, without those too fine for a spacing in metres. */
export function fieldAt(terrain: Terrain, x: number, y: number, z: number, frequency: number, salt: number, spacing = 0, octaves = 4, gain = 0.5): number
{
    const band: Band = { frequency, octaves, gain, seed: 56 + salt };
    return bandSum(terrain, band, x, y, z, spacing, false) * 1.6;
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
    /** The ground's normals from the bands a vertex shows well, with the craters and canyons broad enough for them; the shader adds the rest. */
    normals: Float32Array;
    /** The same from the octaves that colour the ground only; null down to the colour level, where they are the normals. */
    tilts: Float32Array | null;
    /** What the shader colours a vertex from: the continent band, the ridge band, a climate field and the field of surface patches (src/soil-types.ts). */
    colours: Float32Array;
    /** A second climate field on the home planet, elsewhere what the vertices carry of the craters or rifts; then the share of the natural ground that earthworks left, 1 where there are none; then how closed a forest is there and its tone (src/stands.ts). */
    climate: Float32Array;
    /** Each vertex's place in the ground shader's detail noise, which repeats every detailPeriod metres. */
    details: Float32Array;
    /** How far the ground lies below the water's level in metres, negative on land, then the water's level above the radius: the sea's, or a lake's round a lake (0 without a sea); then the two fields of rock types (src/soil-types.ts). */
    water: Float32Array;
    /** The ridge band's warp at each vertex (see warpAt), then how much of its finer octaves erosion left (see ridgeErosion). */
    warps: Float32Array;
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

/** The shader's detail noise repeats every this many metres, so a patch can hand it coordinates small enough for 32-bit floats. */
export const detailPeriod = 4096;

// The slope of the ground in metres per metre from the shading bands, by the chain rule through
// bandHeight, flattened against the up direction, written into `slope`; `fine` is the part from the
// octaves too fine to colour the ground.
function shadeSlope(terrain: Terrain, shade: Shade, up: readonly number[], slope: number[], fine: number[]): void
{
    const { land, ridge, rough } = shade;
    const t = Math.min(1, Math.max(0, (land.sum - 0.02) / 0.28));
    const highland = t * t * (3 - 2 * t);
    const crest = Math.max(0, ridge.sum - 0.3) / 0.7;
    const scale = terrain.relief / terrain.radius;
    const byLand = scale * (2200 + 6 * t * (1 - t) / 0.28 * (7500 * crest * crest + 260 * rough.sum));
    const byRidge = scale * 7500 * highland * 2 * crest / 0.7;
    const byRough = scale * 260 * (0.4 + highland);
    for (let c = 0; c < 3; c++)
    {
        slope[c] = byLand * (land.slope[c] ?? 0) + byRidge * (ridge.slope[c] ?? 0) + byRough * (rough.slope[c] ?? 0) + (shade.shapeSlope[c] ?? 0);
        fine[c] = byRough * (rough.fine[c] ?? 0);
    }
    for (const out of [slope, fine]) {flatten(out, up);}
}

// Takes the part along the up direction out of a slope.
function flatten(out: number[], up: readonly number[]): void
{
    const rise = (out[0] ?? 0) * (up[0] ?? 0) + (out[1] ?? 0) * (up[1] ?? 0) + (out[2] ?? 0) * (up[2] ?? 0);
    for (let c = 0; c < 3; c++) {out[c] = (out[c] ?? 0) - rise * (up[c] ?? 0);}
}

// Writes the unit normal of ground with a slope into vertex `target`.
function putNormal(normals: Float32Array, target: number, up: readonly number[], slope: readonly number[]): void
{
    const [nx, ny, nz] = [(up[0] ?? 0) - (slope[0] ?? 0), (up[1] ?? 0) - (slope[1] ?? 0), (up[2] ?? 0) - (slope[2] ?? 0)];
    const length = Math.hypot(nx, ny, nz);
    normals.set([nx / length, ny / length, nz / length], target * 3);
}

/** Builds one patch of a planet: heights, skirts, detail coordinates and what the ground shader shades it from. */
export function buildPatch(terrain: Terrain, request: PatchRequest): PatchData
{
    const start = performance.now();
    const { face, level, x, y } = request;
    const planetRadius = terrain.radius;
    const spacing = levelSpacing(planetRadius, level);
    const up = [0, 0, 0];
    const works = terrain.groundwork?.worksIn(request, spacing) ?? untouched;
    // From the colour level down the shading comes from that level's octaves, the same on every level.
    const shade = makeShade(levelSpacing(planetRadius, Math.min(level, colourLevel)));

    faceDirection(face, gridCoordinate(level, (x + 0.5) * patchQuads), gridCoordinate(level, (y + 0.5) * patchQuads), up);
    const middle = planetRadius + heightAt(terrain, up[0] ?? 0, up[1] ?? 0, up[2] ?? 0, spacing);
    const origin: [number, number, number] = [(up[0] ?? 0) * middle, (up[1] ?? 0) * middle, (up[2] ?? 0) * middle];
    const wrapped = origin.map(o => o - Math.floor(o / detailPeriod) * detailPeriod);
    const positions = new Float32Array(patchVertices * 3);
    const normals = new Float32Array(patchVertices * 3);
    const tilts = level > colourLevel ? new Float32Array(patchVertices * 3) : null;
    const colours = new Float32Array(patchVertices * 4);
    const climate = new Float32Array(patchVertices * 4);
    const details = new Float32Array(patchVertices * 3);
    const water = new Float32Array(patchVertices * 4);
    const warps = new Float32Array(patchVertices * 4);
    const skirtDepth = spacing + 2;
    const [slope, fine, fields, soil] = [[0, 0, 0], [0, 0, 0], [0, 0], [0, 0, 0]];
    let [minHeight, maxHeight, radius] = [Infinity, -Infinity, 0];

    const put = (target: number, r: number): void =>
    {
        for (let c = 0; c < 3; c++)
        {
            positions[target * 3 + c] = (up[c] ?? 0) * r - (origin[c] ?? 0);
            details[target * 3 + c] = (wrapped[c] ?? 0) + (positions[target * 3 + c] ?? 0);
        }
        radius = Math.max(radius, Math.hypot(positions[target * 3] ?? 0, positions[target * 3 + 1] ?? 0, positions[target * 3 + 2] ?? 0));
    };

    const heights = new Float64Array(side * side);
    for (let j = 0; j < side; j++)
    {
        const v = gridCoordinate(level, y * patchQuads + j);
        for (let i = 0; i < side; i++)
        {
            const [dx = 0, dy = 0, dz = 0] = faceDirection(face, gridCoordinate(level, x * patchQuads + i), v, up);
            const target = j * side + i;
            const raw = terrainHeight(terrain, dx, dy, dz, spacing, shade, works);
            const h = terrain.seaLevel === null ? raw : Math.max(raw, nearLake.level);
            heights[target] = h;
            warps.set([...warped, lastWear], target * 4);
            minHeight = Math.min(minHeight, h);
            maxHeight = Math.max(maxHeight, h);
            put(target, planetRadius + h);

            const [land, ridge, rough] = [shade.land.sum, shade.ridge.sum, shade.rough.sum];
            shadeSlope(terrain, shade, up, slope, fine);
            const natural = levelSlopes(naturalHeight, slope, fine);
            const shaded = levelled(bandHeight(terrain, land, ridge, rough));
            if (nearLake.lake) {lakeSlope(terrain, shaded, slope, fine);}
            if (nearLake.lake || natural < 1)
            {
                for (const out of [slope, fine]) {flatten(out, up);}
            }
            if (tilts)
            {
                putNormal(tilts, target, up, slope);
                for (let c = 0; c < 3; c++) {slope[c] = (slope[c] ?? 0) + (fine[c] ?? 0);}
            }
            putNormal(normals, target, up, slope);
            fields[1] = shade.shape;
            climateAt(terrain, dx, dy, dz, rough, fields);
            if (features.soilTypes) {soilFieldsAt(terrain, dx, dy, dz, shade.spacing, soil);}
            colours.set([land, ridge, fields[0] ?? 0, soil[2] ?? 0], target * 4);
            const stand = terrain.kind === "earth" ? standAt(terrain, dx, dy, dz, spacing) : null;
            climate.set([fields[1], natural, stand?.closed ?? 1, stand?.tone ?? 0], target * 4);
            water.set([nearLake.level - lakeShape(shaded), terrain.seaLevel === null ? 0 : nearLake.level, soil[0] ?? 0, soil[1] ?? 0], target * 4);
        }
    }

    // Skirts: each edge vertex again, dropped straight down, shaded as the edge is.
    edges.forEach((edge, e) =>
    {
        edge.forEach((top, n) =>
        {
            const target = side * side + e * side + n;
            faceDirection(face, gridCoordinate(level, x * patchQuads + top % side), gridCoordinate(level, y * patchQuads + Math.floor(top / side)), up);
            put(target, planetRadius + (heights[top] ?? 0) - skirtDepth);
            for (const array of [normals, tilts]) {array?.copyWithin(target * 3, top * 3, top * 3 + 3);}
            warps.copyWithin(target * 4, top * 4, top * 4 + 4);
            climate.copyWithin(target * 4, top * 4, top * 4 + 4);
            for (const array of [colours, water]) {array.copyWithin(target * 4, top * 4, top * 4 + 4);}
        });
    });

    return { key: request.key, origin, positions, normals, tilts, colours, climate, details, water, warps, radius, minHeight, maxHeight, milliseconds: performance.now() - start };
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
