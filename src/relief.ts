import { abs, ceil, clamp, cos, dot, exp2, float, floor, Fn, If, int, ivec2, length, log2, Loop, mix, mod, pow, renderGroup, sign, sin, smoothstep, sqrt, textureLoad, uniform, uniformArray, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { DataTexture, Vector3 } from "three/webgpu";

import { framePixelRatio } from "./renderer.ts";
import { climateRoughness } from "./surface.ts";
import type { Band, Rift, Terrain } from "./terrain.ts";
import { broadOctaves, carriedSpacings, colourOctaves, continents, craterOctaves, craterSpacings, detail, duneSizes, grad, patchQuads, rayedOctaves, ridgedMean, ridgeLand, ridges, rifts, wind } from "./terrain.ts";

// The height function of src/terrain.ts in TSL, per pixel, so coasts, snowlines and slopes are sharp
// to about a pixel from any distance. A patch's vertices carry the bands' sums and the slope from
// the octaves they show well; here each pixel adds the octaves they leave out, from the very same
// noise, each fading out as its waves shrink towards a pixel. Vertex and pixel together give the same
// ground whatever the level, so nothing changes shape when a patch splits. Craters,
// canyons and dunes are too sharp to blend between vertices unless they are many vertices across, so
// the small ones are worked out here in full.
//
// Where the ground has been levelled (src/groundwork.ts) the vertices carry the levelled height and
// slope, and a pixel adds only the share of its own relief that is left there.
//
// Only the octaves between a patch's vertices and a pixel cost anything, and near the ground that
// is two. The noise reads the seed's permutation table from a texture, so it is the worker's
// noise and not a lookalike.

type Float = Node<"float">;
type Int = Node<"int">;
type Vec3 = Node<"vec3">;
type Vec4 = Node<"vec4">;

/** Where a pixel lies on a planet: its unit direction from the centre, the metres it covers and how fine its patch is (see vertexDetail). */
export interface Spot {
    up: Vec3;
    footprint: Float;
    fineness: Float;
    /** The same for the patch's true level, which the shapes go by. */
    shapeFineness: Float;
    /** The ridge band's warp here, from the vertices. */
    warp: Vec3;
    /** How much of the finer ridges erosion left here, from the vertices. */
    eroded: Float;
}

/** What a vertex carries for a pixel, blended: the bands' sums, the climate field with its share of the hills, the height and the slopes for light and colour. */
export interface Carried {
    land: Float;
    ridge: Float;
    climate: Float;
    height: Float;
    slope: Vec3;
    tilt: Vec3;
    /** The craters' cue or the canyons' depth, as far as the vertices carry them. */
    shape: Float;
    /** The water's level above the radius in metres: the sea's, or a lake's. */
    level: Float;
    /** The share of the natural ground that earthworks left; the height and slopes here have them already. */
    natural: Float;
}

/** The ground at a pixel. */
export interface Relief {
    land: Float;
    ridge: Float;
    climate: Float;
    /** The share of hills this pixel added to the bands, for breaking up other borders. */
    rough: Float;
    /** Metres above the radius, sea floor included. */
    height: Float;
    /** The water's level above the radius here, the sea's or a lake's. */
    level: Float;
    /** The slope that lights the ground, in metres per metre. */
    slope: Vec3;
    /** The slope that colours it, without the hills too fine to. */
    tilt: Vec3;
    /** Bright fresh ground round young craters, 0 to 1, or dark crater floors below 0. */
    crater: Float;
    /** How deep in a canyon, a crevasse or a lava channel, 0 to 1. */
    canyon: Float;
    /** Dune height, about -0.5 to 0.5 at a crest. */
    dune: Float;
}

/** How many of a level's vertex spacings make up a planet's radius. */
export function vertexDetail(level: number): number
{
    return 2 ** level * patchQuads * 2 / Math.PI;
}

/** The texture's extra row, which holds the table itself. */
const tableRow = 256;

// The permutation table as a texture: at (x, y) the table's entries for a cell's four columns of
// corners, so a noise lookup takes one read here and four from the gradients, instead of fourteen.
function permutationTexture({ perm }: Terrain): DataTexture
{
    const p = (i: number): number => perm[i & 255] ?? 0;
    const data = new Uint8Array(256 * 257 * 4);
    for (let y = 0; y < 256; y++)
    {
        for (let x = 0; x < 256; x++)
        {
            data.set([p(p(x) + y), p(p(x) + y + 1), p(p(x + 1) + y), p(p(x + 1) + y + 1)], (y * 256 + x) * 4);
        }
    }
    for (let i = 0; i < 256; i++) {data[(tableRow * 256 + i) * 4] = p(i);}
    const table = new DataTexture(data, 256, 257);
    table.needsUpdate = true;
    return table;
}

/** The terrain's noise. */
interface Noise {
    /** At a point of its lattice: the gradient, then the value. */
    at: (p: Vec3) => Vec4;
    /** The offset of an octave of a band, counted over all bands. */
    shift: (octave: Int) => Vec3;
    /** The offset of an octave of craters. */
    craterShift: (octave: Int) => Vec3;
}
/** One read of the permutation texture, as whole numbers. */
type Table = (x: Float, y: Float) => Vec4;

function makeNoise(terrain: Terrain, table: Table): Noise
{
    const { perm, offsets } = terrain;
    const corner = (i: number): Vector3 =>
    {
        const hash = perm[i & 255] ?? 0;
        return new Vector3(grad(hash, 1, 0, 0), grad(hash, 0, 1, 0), grad(hash, 0, 0, 1));
    };
    // For each entry its own gradient and the next one's, then the octaves' offsets. Kept in a uniform,
    // which reads faster than a texture, and in only one, as a shader may read no more than twelve.
    const shiftsFrom = 512;
    const craterShiftsFrom = shiftsFrom + offsets.length;
    const constants = uniformArray([
        ...Array.from({ length: shiftsFrom }, (_, i) => corner((i >> 1) + (i & 1))),
        ...offsets.map((_, i) => octaveShift(terrain, i, 0.5)),
        ...Array.from({ length: craterOctaves }, (_, o) => octaveShift(terrain, 32 + o, 0.7)),
    ], "vec3");
    const constant = (i: Int): Vec3 => constants.element(i) as unknown as Vec3;
    const noise = Fn(([p]: [Vec3]) =>
    {
        const cell = floor(p).toVar();
        const f = p.sub(cell).toVar();
        const wrapped = mod(cell, 256).toVar();
        const columns = mod(table(wrapped.x, wrapped.y).add(wrapped.z), 256).toVar();
        const u = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10)).toVar();
        const du = f.mul(f).mul(f.sub(1)).mul(f.sub(1)).mul(30).toVar();
        // A column's two corners blended along z: gradient and value, and the value's rise.
        const column = (index: Float, x: number, y: number): { at: Vec4; rise: Float } =>
        {
            const at = int(index).mul(2).toVar();
            const g0 = constant(at).toVar();
            const g1 = constant(at.add(1)).toVar();
            const d0 = dot(g0, f.sub(vec3(x, y, 0))).toVar();
            const d1 = dot(g1, f.sub(vec3(x, y, 1))).toVar();
            return { at: mix(vec4(g0, d0), vec4(g1, d1), u.z).toVar(), rise: d1.sub(d0).toVar() };
        };
        const [a, b, c, d] = [column(columns.x, 0, 0), column(columns.y, 0, 1), column(columns.z, 1, 0), column(columns.w, 1, 1)];
        const near = mix(a.at, b.at, u.y).toVar();
        const far = mix(c.at, d.at, u.y).toVar();
        const all = mix(near, far, u.x).toVar();
        const rise = vec3(
            far.w.sub(near.w),
            mix(b.at.w.sub(a.at.w), d.at.w.sub(c.at.w), u.x),
            mix(mix(a.rise, b.rise, u.y), mix(c.rise, d.rise, u.y), u.x),
        );
        return vec4(all.xyz.add(du.mul(rise)), all.w);
    });
    return { at: p => noise(p), shift: i => constant(i.add(shiftsFrom)), craterShift: i => constant(i.add(craterShiftsFrom)) };
}

// An octave's offset as the worker adds it, wrapped to the noise's period so 32-bit floats keep it.
function octaveShift(terrain: Terrain, index: number, zScale: number): Vector3
{
    const shift = terrain.offsets[index] ?? 0;
    const wrap = (v: number): number => v - Math.floor(v / 256) * 256;
    return new Vector3(wrap(shift), wrap(-shift), wrap(shift * zScale));
}

/**
 * A pattern starts to show when its waves cover this many pixels, and shows whole at the second
 * number: more on a display with small pixels, where finer waves would cost time and not be seen.
 */
const shownFrom = uniform(1).setGroup(renderGroup).onRenderUpdate(() => 1.5 + 1.5 * framePixelRatio()), shownWhole = shownFrom.mul(2.3);

function shown(wavelength: number, footprint: Float): Float
{
    return smoothstep(shownFrom, shownWhole, float(wavelength).div(footprint));
}

/** How to add up a band at a pixel; see bandRest. */
interface BandOptions {
    ridged?: boolean;
    octaves?: number;
    /** Whether the vertices carry the octaves they show well. */
    carried?: boolean;
    /** How much the octaves after the broad ones count. */
    fine?: Float;
    /** Where to look the band up, if not at the spot's direction. */
    at?: Vec3;
}

// What a band's sum and its gradient on the unit sphere lack at a pixel: the octaves the vertices
// leave out, or all of them without `carried`. The loop only visits the octaves from the first the
// vertices don't carry whole to the last the pixel can show.
function bandRest(terrain: Terrain, noise: Noise, band: Band, spot: Spot, options: BandOptions = {}): { sum: Float; slope: Vec3 }
{
    const { ridged = false, octaves = band.octaves, carried = true, fine = float(1), at = spot.up } = options;
    const sum = float(0).toVar();
    const slope = vec3(0).toVar();
    const total = (1 - band.gain ** band.octaves) / (1 - band.gain);
    /** How many vertex spacings the first octave has to a wavelength, over what it takes to carry it. */
    const span = spot.fineness.div(band.frequency * carriedSpacings(terrain, ridged)).toVar();
    const pixels = float(terrain.radius / band.frequency).div(spot.footprint).toVar();
    const first = carried ? clamp(floor(log2(span)), 0, octaves) : float(0);
    const last = clamp(ceil(log2(pixels.div(shownFrom))), 0, octaves).toVar();
    last.assign(fine.greaterThan(0).select(last, last.min(broadOctaves)));
    Loop({ start: int(first), end: int(last), type: "int", condition: "<" }, ({ i }) =>
    {
        const o = float(i);
        const step = exp2(o).toVar();
        const weight = smoothstep(shownFrom, shownWhole, pixels.div(step)).mul(pow(float(band.gain), o)).mul(o.lessThan(broadOctaves).select(1, fine)).div(total).toVar();
        if (carried) {weight.mulAssign(clamp(span.div(step).sub(1), 0, 1).oneMinus());}
        const frequency = step.mul(band.frequency).toVar();
        const n = noise.at(at.mul(frequency).add(noise.shift(int(i).add(band.seed)))).toVar();
        if (ridged)
        {
            const fold = float(1).sub(abs(n.w)).toVar();
            sum.addAssign(weight.mul(fold.mul(fold).sub(ridgedMean)));
            slope.addAssign(n.xyz.mul(weight.mul(fold).mul(sign(n.w)).mul(frequency).mul(-2)));
        }
        else
        {
            sum.addAssign(weight.mul(n.w));
            slope.addAssign(n.xyz.mul(weight.mul(frequency)));
        }
    });
    return { sum, slope };
}

// terrain.ts's craters: the same cells, sizes and shapes. The colour's cue is the strongest
// crater's: bright rays thrown out by the young third, dark floors elsewhere.
function craters(terrain: Terrain, noise: Noise, table: Table, spot: Spot, carried: Float): { slope: Vec3; cue: Float }
{
    const slope = vec3(0).toVar();
    const cue = carried.toVar();
    const entry = (index: Float): Float => table(mod(index, 256), float(tableRow)).x;
    /** How many pixels a crater of the first octave covers, about a quarter of its cell. */
    const pixels = float(terrain.radius / 12).div(spot.footprint).toVar();
    // From the first octave the vertices don't carry to the last the pixel can show.
    const first = clamp(floor(log2(spot.shapeFineness.div(craterSpacings * 3)).add(1.001)), 0, craterOctaves);
    const last = clamp(ceil(log2(pixels.div(shownFrom))), 0, craterOctaves);
    Loop({ start: int(first), end: int(last), type: "int", condition: "<" }, ({ i }) =>
    {
        const o = float(i).toVar();
        const scale = exp2(o).toVar();
        const seen = smoothstep(shownFrom, shownWhole, pixels.div(scale)).toVar();
        const p = spot.up.mul(scale.mul(3)).add(noise.craterShift(int(i))).toVar();
        const cell = mod(floor(p), 256).toVar();
        const key = entry(table(cell.x, cell.y).x.add(cell.z)).toVar();
        const hash = (salt: number): Float => entry(key.add(o.add(salt))).div(256);
        const share = o.mul(0.02).add(0.55).toVar();
        const roll = hash(0).toVar();
        // The hash's second digit takes three more reads and only matters right at the limit.
        If(abs(roll.sub(floor(share.mul(256)).div(256))).lessThan(0.001), () =>
        {
            roll.addAssign(entry(entry(entry(cell.z).add(cell.x).add(o)).add(cell.y)).div(65_536));
        });
        If(roll.lessThanEqual(share), () =>
        {
            const size = hash(40).toVar();
            const r = size.mul(size).mul(0.11).add(0.08).toVar();
            const centre = vec3(hash(80), hash(120), hash(160)).mul(0.3).add(0.35);
            const away = p.sub(floor(p)).sub(centre).toVar();
            const reach = length(away).max(1e-5).toVar();
            const d = reach.div(r).toVar();
            // The rays reach as far as the cell leaves room on every side.
            const edge = float(0.345).div(r).toVar();
            If(d.lessThan(edge), () =>
            {
                const bowl = smoothstep(0, 1, d);
                const t = clamp(d.sub(1).div(0.8), 0, 1);
                const steep = d.lessThan(1).select(bowl.mul(d).mul(float(1).sub(d)).mul(15), t.mul(float(1).sub(t)).mul(-0.25 * 6 / 0.8));
                const bearing = away.div(reach).toVar();
                slope.addAssign(bearing.mul(steep.mul(seen).mul(0.2)));
                const mark = smoothstep(0.4, 0.85, d).sub(1).toVar();
                const young = o.mul(0.01).add(0.16).toVar();
                If(roll.lessThan(young), () =>
                {
                    const blanket = float(1).sub(smoothstep(0.9, edge, d)).toVar();
                    blanket.mulAssign(blanket);
                    // Only the broad ones throw rays; a small one has a plain bright skirt.
                    If(o.lessThan(rayedOctaves), () =>
                    {
                        const streak = smoothstep(-0.5, 0.6, noise.at(bearing.mul(3.7).add(cell)).w.add(noise.at(bearing.mul(9.1).add(cell)).w.mul(0.6)));
                        blanket.mulAssign(mix(streak, float(1), smoothstep(1.8, 1, d)));
                    });
                    // The older of them have darkened again.
                    const fresh = smoothstep(young, 0.02, roll);
                    mark.assign(blanket.mul(smoothstep(0.2, 1, d).mul(0.7).add(0.3)).mul(fresh.mul(0.75).add(0.15)));
                });
                mark.mulAssign(seen);
                If(abs(mark).greaterThan(abs(cue)), () => {cue.assign(mark);});
            });
        });
    });
    return { slope, cue };
}

/** Shapes of a body's own at a pixel: the height they add in metres before the relief, and its slope in metres per metre. */
interface Shape {
    height: Float;
    slope: Vec3;
}

// terrain.ts's rifts, and how deep in one a pixel is.
function cutRift(terrain: Terrain, { band, floor: inner, rim, depth, land: [none, full], level }: Rift, noise: Noise, spot: Spot, land: Float, carried: Float): Shape & { cut: Float }
{
    const cut = carried.toVar();
    const slope = vec3(0).toVar();
    const share = smoothstep(none, full, land).toVar();
    const perPixel = spot.shapeFineness.lessThan(vertexDetail(level) * 0.999);
    If(share.greaterThan(0).and(perPixel), () =>
    {
        const rift = bandRest(terrain, noise, band, spot, { carried: false });
        const t = clamp(abs(rift.sum).sub(inner).div(rim - inner), 0, 1).toVar();
        cut.assign(t.mul(t).mul(float(3).sub(t.mul(2))).oneMinus().mul(share));
        const wall = t.mul(t.oneMinus()).mul(6 / (rim - inner)).mul(sign(rift.sum)).mul(share);
        slope.assign(rift.slope.mul(wall.mul(depth * terrain.relief / terrain.radius)));
    });
    return { height: cut.mul(-depth), slope, cut };
}

// terrain.ts's dunes, which keep out of the canyons.
function dunesAt(terrain: Terrain, noise: Noise, spot: Spot, land: Float, canyon: Float): Shape
{
    const slope = vec3(0).toVar();
    const lowland = smoothstep(-0.15, 0.05, land).oneMinus().mul(canyon.oneMinus()).toVar();
    const dunes = float(0).toVar();
    const broadest = shown(duneSizes[0][0], spot.footprint);
    If(lowland.mul(broadest).greaterThan(0), () =>
    {
        const warp = noise.at(spot.up.mul(30)).toVar();
        const across = vec3(...wind);
        for (const [wavelength, height] of duneSizes)
        {
            const visible = shown(wavelength, spot.footprint).mul(height).toVar();
            // Wrapped to a full turn before the sine, which is poor at large angles on some GPUs.
            const turns = dot(spot.up, across).mul(terrain.radius / wavelength / 2);
            const phase = turns.sub(floor(turns)).mul(2 * Math.PI).add(warp.w.mul(4)).toVar();
            const wave = sin(phase).toVar();
            const fold = abs(wave).oneMinus().max(0).toVar();
            dunes.addAssign(visible.mul(fold.mul(sqrt(fold)).sub(0.45)));
            const rise = across.mul(Math.PI / wavelength).add(warp.xyz.mul(4 * 30 / terrain.radius));
            slope.addAssign(rise.mul(sqrt(fold).mul(sign(wave)).mul(cos(phase)).mul(visible).mul(lowland).mul(-1.5 * terrain.relief)));
        }
    });
    return { height: lowland.mul(dunes).toVar(), slope };
}

/** Builds a planet's relief per pixel: what the vertices carry, completed from the same noise. */
export function makeRelief(terrain: Terrain): (spot: Spot, carried: Carried) => Relief
{
    const permutation = permutationTexture(terrain);
    const table: Table = (x, y) => floor(textureLoad(permutation, ivec2(int(x), int(y))).mul(255).add(0.5));
    const noise = makeNoise(terrain, table);
    return (spot, carried) =>
    {
        const landRest = bandRest(terrain, noise, continents, spot);
        const land = carried.land.add(landRest.sum).toVar();
        const ridgeRest = bandRest(terrain, noise, ridges, spot, { ridged: true, fine: smoothstep(...ridgeLand, land).mul(spot.eroded).toVar(), at: spot.up.add(spot.warp) });
        // Hills on a deep sea floor can't be seen through the water.
        const shallow = terrain.seaLevel === null ? float(1) : smoothstep(-900, -500, carried.height.sub(carried.level)).toVar();
        const roughRest = bandRest(terrain, noise, detail, spot, { octaves: colourOctaves, fine: shallow });
        const ridge = carried.ridge.add(ridgeRest.sum).toVar();
        const rough = roughRest.sum;

        // terrain.ts's bandHeight, as the difference the added octaves make to the height at the vertices.
        const shape = (l: Float, r: Float): Vec4 =>
        {
            const t = clamp(l.sub(0.02).div(0.28), 0, 1).toVar();
            const crest = r.sub(0.3).max(0).div(0.7).toVar();
            return vec4(t.mul(t).mul(float(3).sub(t.mul(2))), crest, t.mul(t.oneMinus()).mul(6 / 0.28), 0).toVar();
        };
        const [before, after] = [shape(carried.land, carried.ridge), shape(land, ridge)];
        const mountain = (s: Vec4): Float => s.x.mul(s.y).mul(s.y).mul(7500);
        const height = carried.height.add(carried.natural.mul(landRest.sum.mul(2200).add(mountain(after)).sub(mountain(before)).add(after.x.add(0.4).mul(260).mul(rough)).mul(terrain.relief))).toVar();
        const added = landRest.slope.mul(after.z.mul(after.y).mul(after.y).mul(7500).add(2200))
            .add(ridgeRest.slope.mul(after.x.mul(after.y).mul(7500 * 2 / 0.7)))
            .add(roughRest.slope.mul(after.x.add(0.4).mul(260)))
            .mul(terrain.relief / terrain.radius).toVar();

        const extras = vec3(0).toVar();
        if (terrain.kind === "moon")
        {
            const { slope, cue } = craters(terrain, noise, table, spot, carried.shape);
            added.addAssign(slope);
            extras.x.assign(cue.mul(carried.natural));
        }
        const cuts = rifts[terrain.kind];
        if (cuts)
        {
            const rift = cutRift(terrain, cuts, noise, spot, land, carried.shape);
            added.addAssign(rift.slope);
            height.addAssign(rift.height.mul(terrain.relief).mul(carried.natural));
            extras.y.assign(rift.cut);
            if (terrain.kind === "desert")
            {
                const dunes = dunesAt(terrain, noise, spot, land, rift.cut);
                added.addAssign(dunes.slope);
                height.addAssign(dunes.height.mul(terrain.relief).mul(carried.natural));
                extras.z.assign(dunes.height.div(duneSizes[0][1]).mul(carried.natural));
            }
        }
        added.mulAssign(carried.natural);
        added.subAssign(spot.up.mul(dot(added, spot.up)));
        return {
            land, ridge, rough, height, level: carried.level,
            climate: carried.climate.add(rough.mul(climateRoughness)).toVar(),
            slope: carried.slope.add(added).toVar(),
            tilt: carried.tilt.add(added).toVar(),
            crater: extras.x, canyon: extras.y, dune: extras.z,
        };
    };
}

/** The slope of ground with a blended normal, in metres per metre along the surface. */
export function slopeOf(normal: Vec3, up: Vec3): Vec3
{
    return up.sub(normal.div(dot(normal, up).max(0.05)));
}

