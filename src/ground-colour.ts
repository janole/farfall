import { abs, clamp, dot, exp, float, fwidth, If, length, mix, sign, sin, smoothstep, sqrt, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color } from "three/webgpu";

import { iceCracks, lavaHeat } from "./crust.ts";
import { features } from "./features.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { valueNoise } from "./pixel-noise.ts";
import type { Relief } from "./relief.ts";
import type { SoilLayer, SoilShares } from "./soil.ts";
import type { Stone, Stones } from "./soil-types.ts";
import { soilRules, stoneBorder, stoneSets } from "./soil-types.ts";
import { earthClimate, woods } from "./surface.ts";
import type { Terrain } from "./terrain.ts";
import { detailPeriod, wind } from "./terrain.ts";

// The colour of a body's ground in TSL, per pixel, from its relief (src/relief.ts), the latitude and
// the worker's climate fields. Each kind of body has its own rules over its own palette roles: an
// Earth-like planet gets seas tinted by their depth, beaches, biomes by temperature and moisture,
// snow on the peaks and ice caps at the poles; the moon grey highlands, dark basins and bright rays
// round young craters; the desert planet red sand, pale dunes, banded canyon walls and frost at the
// poles; the ice world white and blue-grey sheets, blue crevasses and seas of floes; the volcanic one
// black basalt with sulphur on it and lava that glows. Borders that should be sharp are only as soft as a pixel needs.
//
// Rock, soil and sand take the colours of the rock type a place lies on (src/soil-types.ts), and on
// all that lies the surface: a list of types, each over the ones before by its share, which gives the
// colour as well as what the scans show up close (src/soil.ts), so the two agree at every height.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;

/** A pixel's colour, and how deep the water over it is in metres: negative on land, and on ice. */
export interface GroundColour {
    colour: Vec3;
    water: Float;
    /** 1 on open water, 0 on land and ice. */
    sea: Float;
    /** How much of a forest's ground it is, 0 to 1, and how wet, on the climate's scale. */
    wooded: Float;
    /** The share of its trees that have broad leaves. */
    broad: Float;
    moisture: Float;
    /** The ground's colour without any water over it. */
    bed: Vec3;
    /** How much of it lies flat whatever the ground under it does, 0 to 1: water, a frozen sea or lava. */
    flat: Float;
    /** How much of it the scans leave alone, 0 to 1: a frozen sea or lake, an ice cap or lava. */
    sealed: Float;
    /** How wet the ground is by the water, 0 to 1, which makes it shine a little. */
    damp: Float;
    /** How deep in snow it is, 0 to 1, which goes over its colour; see lieOfSnow. */
    snow: Float;
    /** What it is made of close up; null where the scans don't lie. */
    soil: SoilShares | null;
    /** The light it gives off itself; null for none. */
    glow: Vec3 | null;
}

/** The size of the smallest patches of bare earth, in metres; it divides detailPeriod. */
const patchCell = 32;

/** A palette role as a colour in a shader. */
export function tone(role: Role): Vec3
{
    const { r, g, b } = new Color(color(role));
    return vec3(r, g, b);
}

/** A colour built up by laying roles over each other. */
class Paint
{
    readonly colour;

    constructor(role: Role | Vec3)
    {
        this.colour = (typeof role === "string" ? tone(role) : vec3(role)).toVar();
    }

    lay(role: Role | Vec3, share: Float): void
    {
        this.colour.assign(mix(this.colour, typeof role === "string" ? tone(role) : role, share));
    }
}

/** The colours of the rock type at a pixel, and how much its cliffs show layers. */
interface StoneColours {
    rock: Vec3;
    soil: Vec3;
    sand: Vec3;
    layered: Float;
}

// A planet's rock types at a pixel; the borders are frayed by the patches.
function stoneHere(terrain: Terrain, { stone: [first, second], patch }: Pixel): StoneColours
{
    const set: Stones = stoneSets[terrain.stones];
    const [common] = set;
    if (!features.soilTypes) {return { rock: tone(common.rock), soil: tone(common.soil), sand: tone(common.sand), layered: float(common.layered) };}
    const { width, fray } = stoneBorder;
    const beyond = (field: Float, border: number): Float => smoothstep(border - width, border + width, field.add(patch.mul(fray))).toVar();
    const shares = [beyond(first, stoneBorder.first), beyond(first.negate(), stoneBorder.first), beyond(second, stoneBorder.second)];
    const blend = <T extends Float | Vec3>(of: (stone: Stone) => T): T => shares.reduce((under, share, n) => mix(under as Vec3, of(set[n + 1] ?? common) as Vec3, share) as Node as T, of(common)).toVar() as Node as T;
    return { rock: blend(({ rock }) => tone(rock)), soil: blend(({ soil }) => tone(soil)), sand: blend(({ sand }) => tone(sand)), layered: blend(({ layered }) => float(layered)) };
}

/** A surface type lying over those before it: how much of the ground it takes, what the scans show of it, and its colour with how strongly it covers the one below, or null to leave that. */
interface SurfaceType {
    layer: SoilLayer;
    share: Float;
    colour: readonly [Vec3, number] | null;
}

// Lays surface types over each other, the first one everywhere: their colours onto the paint, and what is left of each in the end.
function laySurface(paint: Paint, bottom: SoilLayer, types: readonly SurfaceType[]): SoilShares | null
{
    for (const { share, colour } of types)
    {
        if (colour) {paint.lay(colour[0], share.mul(colour[1]));}
    }
    if (!features.scannedSoil) {return null;}
    const shares: SoilShares = {};
    const open = float(1).toVar();
    for (const { layer, share } of [...types].reverse())
    {
        const part = open.mul(share).toVar();
        shares[layer] = shares[layer]?.add(part) ?? part;
        open.subAssign(part);
    }
    shares[bottom] = shares[bottom]?.add(open) ?? open;
    return shares;
}

/** Patches gather in one another's noise too fine to show from far off, so their borders soften there and the mean colour stays. */
function patchy(from: number, to: number, value: Float, crisp: Float): Float
{
    const [middle, half] = [(from + to) / 2, (to - from) / 2];
    const t = value.sub(middle).mul(crisp.div(half * 2)).add(0.5).clamp(0, 1).toVar();
    return t.mul(t).mul(t.mul(-2).add(3)).toVar();
}

/** How sharp the borders of patches are where a pixel covers so many metres: 1 close by, less from afar. */
export function crispness(footprint: Float): Float
{
    return smoothstep(60, 700, footprint).mul(2.5).add(1).reciprocal().toVar();
}

// Loose stones on slopes too steep for soil and not yet cliffs, 0 to 1, before patches break it up.
function screeSlope(lean: Float): Float
{
    return smoothstep(...soilRules.scree.from, lean).mul(smoothstep(...soilRules.scree.to, lean)).toVar();
}

// How steep, 0 to 1, as the share of bare rock: from about 23°.
function steepness(tilt: Vec3): Float
{
    const slope = float(1).sub(float(1).div(sqrt(dot(tilt, tilt).add(1))));
    return smoothstep(0.08, 0.2, slope).toVar();
}

/** The sine of the latitude, measured from a body's spin axis; 0 at the equator, 1 at the poles. */
function latitude({ axis }: Terrain, up: Vec3): Float
{
    return abs(dot(up, vec3(...axis))).toVar();
}

/** Uphill along it is towards the nearer pole, so ground that rises that way faces the midday sun. */
function sunward({ axis }: Terrain, up: Vec3): Vec3
{
    const pole = vec3(...axis);
    return pole.mul(sign(dot(up, pole)));
}

// How much of the ground broad crowns hide where trees stand on a share of it.
function canopy(share: Float): Float
{
    const open = share.oneMinus();
    return open.mul(open).oneMinus().toVar();
}

// The Earth-like planet. Temperature falls towards the poles and with height; moisture is a noise
// field, drier in the subtropics, wetter along the creases between hills. Below sea level the colour
// is the water's, tinted by depth over the sea floor; lakes the same at their own level. Where the
// water is cold enough it freezes.
function earth(terrain: Terrain, up: Vec3, relief: Relief, fields: Float, pixelSpot: Pixel): GroundColour
{
    const { closed, crisp, detail, footprint, patch } = pixelSpot;
    const stone = stoneHere(terrain, pixelSpot);
    const { polarPower, polarCold, warmthSpread, coolingHeight, moistureBase, moistureSpread, dryBelt, coast } = earthClimate;
    const { height } = relief;
    const above = height.sub(relief.level).toVar();
    // Lakes stand above the sea: the cold goes by the height above it.
    const lake = relief.level.sub(terrain.seaLevel ?? 0).toVar();
    const altitude = above.add(lake).toVar();
    const pixel = fwidth(above).max(0.01).toVar();
    const lat = latitude(terrain, up);
    const crease = relief.ridge.sub(0.63).toVar();
    const warmth = float(1).sub(lat.pow(polarPower).mul(polarCold)).add(fields.mul(warmthSpread)).toVar();
    const temperature = warmth.sub(altitude.max(0).div(coolingHeight)).add(relief.rough.mul(0.12)).toVar();
    const belt = lat.sub(dryBelt.at).div(dryBelt.width);
    const moisture = relief.climate.mul(moistureSpread).add(moistureBase).sub(exp(belt.mul(belt).negate()).mul(dryBelt.amount))
        .add(smoothstep(0, coast.height, above).oneMinus().mul(coast.amount)).add(crease.mul(0.3)).toVar();
    /** The climate the trees go by, which knows nothing of slopes and ridges. */
    const mild = moisture.sub(crease.mul(0.3)).toVar();
    // Slopes that face the equator are drier.
    moisture.subAssign(dot(relief.tilt, sunward(terrain, up)).mul(0.5));
    const steep = steepness(relief.tilt);

    // Ice where it is cold enough, over the sea and lakes as well as the land, breaking up along its edge.
    const cold = float(0.1).sub(warmth).add(lake.div(coolingHeight)).sub(crease.mul(0.16)).sub(relief.climate.mul(0.05)).toVar();
    const ice = smoothstep(-0.008, 0.008, cold).toVar();

    const depth = above.negate().max(0).toVar();
    const sunk = new Paint(stone.sand);
    sunk.lay("shallowSea", exp(depth.div(-1.5)).oneMinus().mul(0.75).add(0.25));
    sunk.lay("deepSea", exp(depth.div(-220)).oneMinus());
    sunk.lay("abyss", exp(depth.div(-1500)).oneMinus());

    const lean = length(relief.tilt).toVar();
    const land = new Paint("dryland");
    // Dry country shows what it stands on, wet country hardly.
    if (features.soilTypes)
    {
        land.lay(mix(stone.sand, stone.soil, 0.35), float(0.65));
        land.lay("savanna", smoothstep(0.26, 0.36, moisture).mul(0.85));
        land.lay("grassland", smoothstep(0.42, 0.5, moisture).mul(0.95));
    }
    else
    {
        land.lay("savanna", smoothstep(0.26, 0.36, moisture));
        land.lay("grassland", smoothstep(0.42, 0.5, moisture));
    }
    const forest = canopy(smoothstep(...woods.forest, moisture));
    const taiga = smoothstep(...woods.taiga.cold, temperature).mul(smoothstep(...woods.taiga.wet, moisture)).toVar();
    const tundra = smoothstep(...woods.tundra, temperature).toVar();
    // Glades are meadows.
    land.lay("meadow", forest.max(taiga));
    land.lay("forest", forest.mul(closed));
    land.lay("taiga", taiga.mul(closed));
    land.lay("tundra", tundra);
    // Sand in some bays and not in others; a beach narrower than a pixel only tints it.
    const sandy = smoothstep(0.02, -0.06, crease).toVar();
    const line = clamp(float(2).div(pixel), 0, 1).toVar();
    const shore = smoothstep(0.5, pixel.add(2.5), above).oneMinus().mul(line).mul(sandy.mul(0.7)).mul(smoothstep(0.25, 0.42, lean).oneMinus()).toVar();
    const bare = steep.max(smoothstep(2600, 4200, altitude).mul(0.8)).toVar();

    // Bare earth shows through thin turf in patches, more of it the drier and the steeper it is, and gravel lies below the rock.
    const broadly = (features.soilTypes ? patch : relief.rough).mul(0.9).toVar();
    const speckle = float(0).toVar();
    const fine = smoothstep(8, 2, footprint).toVar();
    If(fine.greaterThan(0), () => { speckle.assign(valueNoise(detail.div(patchCell), detailPeriod / patchCell).value.mul(fine).mul(0.5)); });
    const patches = broadly.add(speckle).toVar();
    const grown = forest.max(taiga).toVar();
    const worn = patchy(-0.12, 0.12, patches.sub(0.42).add(smoothstep(0.5, 0.25, moisture).mul(0.4)).add(lean.min(0.4).mul(0.6)).sub(grown.mul(0.5)), crisp);
    const stony = patchy(-0.1, 0.1, patches.negate().sub(0.55).sub(grown.mul(0.3)).add(smoothstep(0.2, 0.42, lean).mul(0.6)).add(tundra.mul(0.25)), crisp);
    const rubble = mix(stone.rock, tone("gravel"), 0.4).toVar();
    // Cliffs of layered rock are banded by height, plain where the bands are thinner than a pixel.
    const bands = float(0).toVar();
    const rise = fwidth(height).toVar();
    If(steep.greaterThan(0).and(rise.lessThan(12)), () => { bands.assign(sin(height.div(9).add(sin(height.div(41)).mul(2.2))).mul(smoothstep(12, 4, rise)).mul(stone.layered).mul(steep)); });
    const cliff = stone.rock.mul(bands.mul(0.16).add(1)).toVar();
    const types: SurfaceType[] = [{ layer: "soil", share: worn, colour: [stone.soil, 0.6] }];
    const scree = float(0).toVar();
    const damp = float(0).toVar();
    if (features.soilTypes)
    {
        const rules = soilRules;
        // By the trees' climate, as the plants keep off scree and cracked earth by it.
        const arid = smoothstep(...rules.cracked.dry, mild).toVar();
        const clay = smoothstep(0.44, 0.54, moisture).mul(smoothstep(0.16, 0.06, lean)).mul(forest.max(taiga).mul(closed).oneMinus()).mul(patchy(0.2, 0.36, patches, crisp));
        const [cracked, drifts] = [float(0).toVar(), float(0).toVar()];
        If(arid.greaterThan(0), () =>
        {
            cracked.assign(arid.mul(smoothstep(...rules.cracked.level, lean)).mul(patchy(rules.cracked.patch[1], rules.cracked.patch[0], patch, crisp).oneMinus()));
            // The small patches the other way round, or the bare earth would edge every drift like a contour line.
            drifts.assign(arid.mul(smoothstep(0.35, 0.2, lean)).mul(patchy(-0.04, 0.36, broadly.sub(speckle), crisp)));
        });
        types.push(
            { layer: "mud", share: clay, colour: [mix(tone("clay"), stone.soil, 0.5), 0.75] },
            { layer: "cracked", share: cracked, colour: [mix(tone("crackedEarth"), stone.sand, 0.5), 0.75] },
            { layer: "ripples", share: drifts, colour: [stone.sand, 0.75] },
        );
        const { cold: chilly, dry, byCold, byDry, byWoods, patch: [from, to] } = rules.scree;
        const slope = screeSlope(lean);
        If(slope.greaterThan(0), () =>
        {
            const loose = patch.add(smoothstep(...chilly, temperature).mul(byCold)).add(smoothstep(...dry, mild).mul(byDry)).sub(woodland(mild, temperature, tundra).mul(byWoods));
            scree.assign(slope.mul(patchy(from, to, loose, crisp)));
        });
        // Wet ground by the water, muddy where there is no sand.
        damp.assign(smoothstep(-0.3, 0.05, above).mul(smoothstep(0.3, pixel.add(1.8), above).oneMinus()).mul(line));
    }
    types.push({ layer: "gravel", share: stony, colour: [rubble, 0.6] }, { layer: "rock", share: bare, colour: [cliff, 1] });
    if (features.soilTypes)
    {
        const muddy = smoothstep(0.6, pixel.add(3), above).oneMinus().mul(line).mul(sandy.oneMinus()).mul(smoothstep(0.34, 0.14, lean)).mul(0.85);
        types.push({ layer: "scree", share: scree, colour: [stone.rock.mul(0.92), 0.9] }, { layer: "mud", share: muddy, colour: [mix(tone("mud"), stone.soil, 0.3), 0.85] });
    }
    types.push({ layer: "sand", share: shore, colour: [stone.sand, 1] });
    const snow = (features.snowyPeaks ? lieOfSnow(temperature, crease, relief.tilt, dot(relief.tilt, sunward(terrain, up))) : smoothstep(0.14, 0.05, temperature).mul(steep.mul(0.7).oneMinus())).toVar();
    if (!features.snowyPeaks) {types.push({ layer: "sand", share: snow, colour: [tone("snow"), 1] });}
    const soil = laySurface(land, "turf", types);
    land.colour.mulAssign(damp.mul(-0.35).add(1));
    // By the trees' own climate, so the floor under them ends where they do and not at a crest, where the slope flips.
    const stands = canopy(smoothstep(...woods.forest, mild)).max(smoothstep(...woods.taiga.cold, temperature).mul(smoothstep(...woods.taiga.wet, mild)));
    const wooded = stands.mul(closed).mul(tundra.oneMinus()).mul(bare.max(scree).oneMinus());

    const wet = smoothstep(pixel.mul(-0.5), pixel.mul(0.5).max(0.02), depth.sub(above.max(0))).toVar();
    const colour = mix(mix(land.colour, sunk.colour, wet), tone("seaIce"), ice).toVar();
    // Near the ground the shoreline is soft over the first metre and a half of water.
    const sea = smoothstep(pixel.mul(-0.5), pixel.mul(0.5).max(1.5), above.negate()).mul(ice.oneMinus()).toVar();
    return { colour, water: mix(above.negate(), float(-20), ice), sea, wooded, broad: smoothstep(0.42, 0.56, temperature), moisture, bed: land.colour, flat: sea, sealed: ice, damp, snow: features.snowyPeaks ? snow.mul(wet.oneMinus()).mul(ice.oneMinus()).toVar() : float(0), soil, glow: null };
}

// src/scatter/trees.ts's woodland.
function woodland(moisture: Float, temperature: Float, tundra: Float): Float
{
    const taiga = smoothstep(...woods.taiga.cold, temperature).mul(smoothstep(...woods.taiga.wet, moisture));
    return smoothstep(...woods.forest, moisture).max(taiga).mul(tundra.oneMinus());
}

// Snow from a line of cold upwards, 0 to 1: it reaches further down in hollows and on slopes away
// from the midday sun, and slides off steep ones.
function lieOfSnow(temperature: Float, crease: Float, tilt: Vec3, facing: Float): Float
{
    const cold = float(0.2).sub(temperature).sub(crease.mul(0.12)).sub(facing.clamp(-1, 1).mul(0.08));
    return smoothstep(-0.04, 0.06, cold).mul(smoothstep(1.3, 0.6, length(tilt)));
}

// Ground on a body without water or woods.
function dry(colour: Vec3, soil: SoilShares | null): GroundColour
{
    return { colour, water: float(-1000), sea: float(0), wooded: float(0), broad: float(0), moisture: float(0), bed: colour, flat: float(0), sealed: float(0), damp: float(0), snow: float(0), soil: features.soilTypes ? soil : null, glow: null };
}

// The moon: light highlands, dark lava basins where the continent band is low, darker rock on
// steep slopes and bright fresh ground round the younger craters.
function moon(terrain: Terrain, relief: Relief, pixel: Pixel): GroundColour
{
    const { patch, crisp } = pixel;
    const stone = stoneHere(terrain, pixel);
    const [steep, lean] = [steepness(relief.tilt), length(relief.tilt).toVar()];
    const paint = new Paint(stone.sand);
    paint.lay(stone.soil, smoothstep(-0.12, -0.15, relief.land.add(relief.climate.mul(0.05)).add(relief.ridge.sub(0.63).mul(0.08))));
    // Stones thrown out of the young craters lie round them.
    const strewn = patchy(0.12, 0.3, patch.add(relief.crater.max(0).mul(0.6)), crisp);
    const soil = laySurface(paint, "sand", [
        { layer: "gravel", share: strewn, colour: null },
        { layer: "rock", share: steep, colour: [stone.rock, 0.5] },
        { layer: "scree", share: screeSlope(lean).mul(patchy(-0.15, 0.1, patch, crisp)), colour: [stone.rock, 0.4] },
    ]);
    paint.lay("moonEjecta", relief.crater.max(0).mul(0.85));
    const shade = relief.crater.min(0).mul(0.25).add(relief.climate.mul(0.25)).add(1);
    return dry(paint.colour.mul(shade), soil);
}

// The desert planet: rust-red sand, butterscotch dust on the high plains, pale dune crests, canyon
// walls banded by height with dark floors, bare rock on steep slopes and frost at the poles.
function desert(terrain: Terrain, up: Vec3, relief: Relief, pixel: Pixel): GroundColour
{
    const { patch, crisp } = pixel;
    const stone = stoneHere(terrain, pixel);
    const { land, climate, dune, canyon, height } = relief;
    const steep = steepness(relief.tilt);
    const crease = relief.ridge.sub(0.63).toVar();
    const paint = new Paint(stone.sand);
    paint.lay("desertDust", smoothstep(0, 0.3, land.add(climate.mul(0.12)).add(crease.mul(0.3))).mul(0.8));
    paint.lay("desertDust", smoothstep(0.1, 0.45, dune).mul(0.7));
    paint.lay(stone.soil, smoothstep(-0.08, -0.3, land.add(climate.mul(0.15)).add(crease.mul(0.25))).mul(0.8));
    // Pale dust settles on the slopes away from the wind and is blown off those facing it.
    const lee = dot(relief.tilt, vec3(...wind)).toVar();
    paint.lay("desertDust", smoothstep(0.01, 0.2, lee).mul(0.5));
    paint.lay(stone.rock, smoothstep(-0.01, -0.2, lee).mul(0.5));
    // Canyon walls in strata: rock and paler layers by height, plain where the layers are thinner than a pixel.
    const layered = smoothstep(120, 40, fwidth(height));
    const bands = sin(height.div(55).add(sin(height.div(230)).mul(2))).mul(0.5).mul(layered).add(0.5).toVar();
    const wall = steep.min(0.5).max(canyon.mul(steep)).toVar();
    paint.lay(stone.rock, wall.mul(bands.mul(0.7).add(0.3)));
    paint.lay("desertStratum", wall.mul(canyon).mul(bands.oneMinus()).mul(0.6));
    paint.lay(stone.soil, smoothstep(0.6, 1, canyon).mul(steep.oneMinus()));
    const lean = length(relief.tilt).toVar();
    const lowland = smoothstep(0.05, -0.15, land).mul(canyon.oneMinus()).toVar();
    // Wind has blown the sand off the plains' stones and left it rippled in the basins; the deepest ground was once wet.
    const soil = laySurface(paint, "sand", [
        { layer: "gravel", share: patchy(0.02, 0.22, patch.negate().sub(lowland.mul(0.5)), crisp), colour: [stone.rock, 0.35] },
        { layer: "ripples", share: lowland.max(patchy(0.1, 0.3, patch, crisp)), colour: null },
        { layer: "cracked", share: smoothstep(0.6, 1, canyon).max(smoothstep(-0.2, -0.32, land)).mul(smoothstep(0.12, 0.04, lean)).mul(patchy(-0.1, 0.1, patch, crisp)), colour: [stone.sand, 0.25] },
        { layer: "rock", share: steep, colour: null },
        { layer: "scree", share: screeSlope(lean).mul(patchy(-0.1, 0.1, patch, crisp)), colour: [stone.rock, 0.5] },
    ]);
    const lat = latitude(terrain, up).add(crease.mul(0.05)).add(climate.mul(0.03));
    paint.lay("desertFrost", smoothstep(0.936, 0.944, lat).mul(steep.mul(0.6).oneMinus()));
    return dry(paint.colour.mul(climate.mul(0.2).add(crease.mul(0.5)).add(1)), soil);
}

// Where what fills the basins of a body without water stands over the ground, sharp to a pixel.
function filled(terrain: Terrain, { height, level }: Relief): Float
{
    if (terrain.seaLevel === null) {return float(0);}
    const above = height.sub(level).toVar();
    const pixel = fwidth(above).max(0.2);
    return smoothstep(0, pixel.mul(-2), above).toVar();
}

// The ice world: white sheets with blue-grey ones between them, bare rock on the steepest slopes,
// crevasses that go from blue to near black, and frozen seas of floes with leads between them.
function ice(terrain: Terrain, up: Vec3, relief: Relief, pixel: Pixel): GroundColour
{
    const { crisp, detail, footprint, patch } = pixel;
    const stone = stoneHere(terrain, pixel);
    const { land, climate, canyon, rough, ridge } = relief;
    const crease = ridge.sub(0.63).toVar();
    const steep = steepness(relief.tilt);
    const paint = new Paint(stone.sand);
    // Old ice, swept clear of snow by the wind.
    const swept = smoothstep(-0.05, 0.35, climate.add(crease.mul(0.7)).add(dot(relief.tilt, vec3(...wind)).mul(1.5))).toVar();
    paint.lay(stone.soil, swept.mul(0.85));
    paint.lay("iceBlue", smoothstep(0.25, 0.6, climate.sub(land.mul(0.6)).add(rough.mul(0.3))).mul(0.4));
    const bare = smoothstep(0.45, 0.95, steep).mul(canyon.oneMinus()).mul(smoothstep(-0.05, 0.2, crease.add(climate.mul(0.2)))).toVar();
    // Snow lies in ridges the wind made, and old ice is cracked.
    const soil = laySurface(paint, "sand", [
        { layer: "ripples", share: patchy(-0.1, 0.12, patch, crisp), colour: null },
        { layer: "cracked", share: swept.mul(patchy(-0.2, 0.05, patch.negate(), crisp)), colour: null },
        { layer: "scree", share: screeSlope(length(relief.tilt)).mul(canyon.oneMinus()).mul(patchy(0.1, 0.25, patch, crisp)), colour: [stone.rock, 0.6] },
        { layer: "rock", share: bare.max(canyon.mul(steep)), colour: null },
    ]);
    paint.lay(stone.rock, bare.mul(0.85));
    paint.lay("iceBlue", smoothstep(0.05, 0.5, canyon).mul(0.85));
    // Near black from close by; from afar the thin line is only as dark as its walls.
    paint.lay("iceDeep", smoothstep(0.4, 1, canyon).mul(smoothstep(400, 60, footprint).mul(0.6).add(0.3)));

    const frozen = filled(terrain, relief);
    const floes = new Paint("iceFloe");
    floes.lay("iceSheet", smoothstep(-0.3, 0.3, climate.add(crease)).mul(0.75));
    // The leads far off, where the cracks are too fine to see, are the ridges' own creases.
    floes.lay("iceLead", smoothstep(0.1, 0.28, crease).mul(0.7));
    const open = float(0).toVar();
    if (terrain.seaLevel !== null) {If(frozen.greaterThan(0), () => { open.assign(iceCracks({ up, detail, footprint })); });}
    floes.lay("iceLead", open.mul(0.85));
    // A crevasse can go deeper than the sea's level: its floor lies as flat, but no floes drift there.
    const drifting = frozen.mul(canyon.oneMinus());
    return { ...dry(mix(paint.colour.mul(climate.mul(0.06).add(1)), floes.colour, drifting).toVar(), soil), flat: frozen, sealed: frozen };
}

/** How bright the hottest lava is, on the scale of a sunlit white ground's 1. */
const lavaPower = 2.6;

// The volcanic world: black basalt, paler where ash lies and rusty or yellow with sulphur round
// where it steams, and lava in the channels and basins: dark plates with the glow between them,
// which also lights the channels' walls. A road across it lies on ground of its own.
function volcanic(terrain: Terrain, up: Vec3, relief: Relief, pixel: Pixel): GroundColour
{
    const { crisp, detail, footprint, natural, patch } = pixel;
    const stone = stoneHere(terrain, pixel);
    const { land, climate, rough, ridge } = relief;
    const canyon = relief.canyon.mul(natural).toVar();
    const crease = ridge.sub(0.63).toVar();
    const steep = steepness(relief.tilt);
    const paint = new Paint(stone.rock);
    const ashen = smoothstep(-0.1, 0.5, climate.add(land.mul(0.7)).add(crease.mul(0.5))).toVar();
    paint.lay(stone.sand, ashen.mul(0.75));
    paint.lay(stone.soil, smoothstep(0.1, 0.5, climate.negate().add(crease.mul(0.8)).add(rough.mul(0.4))).mul(0.7));
    paint.lay("sulphur", smoothstep(0.34, 0.62, climate.sub(crease.mul(0.9)).add(rough.mul(0.5))).mul(steep.oneMinus()).mul(0.75));
    paint.lay(stone.rock, steep.mul(0.7));
    // Bare lava, cinders on it, and ash in drifts where it has come down.
    const soil = laySurface(paint, "rock", [
        { layer: "gravel", share: patchy(-0.12, 0.12, patch, crisp).mul(steep.oneMinus()), colour: null },
        { layer: "ripples", share: patchy(0.25, 0.5, ashen.sub(patch.mul(0.8)), crisp).mul(steep.oneMinus()), colour: [stone.sand, 0.35] },
        { layer: "scree", share: screeSlope(length(relief.tilt)).mul(patchy(-0.1, 0.1, patch, crisp)), colour: null },
    ]);

    const pool = filled(terrain, relief);
    const molten = smoothstep(0.86, 0.97, canyon).max(pool).toVar();
    const heat = float(0).toVar();
    If(molten.greaterThan(0), () => { heat.assign(lavaHeat({ up, detail, footprint })); });
    const colour = mix(paint.colour, tone("lavaCrust"), molten.max(smoothstep(0.1, 0.8, canyon).mul(0.8)));
    const burning = mix(tone("lavaDeep"), tone("lavaBright"), heat.mul(heat)).mul(heat.mul(heat).mul(lavaPower).add(heat.mul(0.35)).add(0.03));
    // The walls catch the glow from below, the more the nearer they are to it.
    const walls = tone("lavaDeep").mul(canyon.mul(canyon).mul(0.16));
    return { ...dry(colour.toVar(), soil), flat: pool, sealed: molten, glow: mix(walls, burning, molten).toVar() };
}

/** What else a pixel's colour may need: its place in the detail noise, the metres it covers, how sharp patches are there (see crispness), the share of the natural ground that earthworks left, how closed a forest is there, 0 in a glade to 1, and the fields of rock types and of surface patches (src/soil-types.ts). */
interface Pixel {
    detail: Vec3;
    footprint: Float;
    crisp: Float;
    natural: Float;
    closed: Float;
    stone: readonly [Float, Float];
    patch: Float;
}

/** A pixel's ground colour by its body's kind; `fields` is the home planet's second climate field. */
export function groundColour(terrain: Terrain, up: Vec3, relief: Relief, fields: Float, pixel: Pixel): GroundColour
{
    if (terrain.kind === "ice") {return ice(terrain, up, relief, pixel);}
    if (terrain.kind === "volcanic") {return volcanic(terrain, up, relief, pixel);}
    if (terrain.kind === "moon") {return moon(terrain, relief, pixel);}
    if (terrain.kind === "desert") {return desert(terrain, up, relief, pixel);}
    return earth(terrain, up, relief, fields, pixel);
}
