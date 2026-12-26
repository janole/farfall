import { abs, clamp, dot, exp, float, fwidth, If, length, mix, sign, sin, smoothstep, sqrt, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color } from "three/webgpu";

import { iceCracks, lavaHeat } from "./crust.ts";
import { features } from "./features.ts";
import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import { valueNoise } from "./pixel-noise.ts";
import type { Relief } from "./relief.ts";
import type { SoilShares } from "./soil.ts";
import { soilLoaded } from "./soil.ts";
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
    /** How much of it is a frozen sea, a frozen lake or an ice cap, 0 to 1. */
    frozen: Float;
    /** How deep in snow it is, 0 to 1, which goes over its colour; see lieOfSnow. */
    snow: Float;
    /** What it is made of close up; null where the scans don't lie. */
    soil: SoilShares | null;
    /** The light it gives off itself; null for none. */
    glow: Vec3 | null;
}

/** The size of the patches of bare earth, in metres; it divides detailPeriod. */
const patch = 32;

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

    constructor(role: Role)
    {
        this.colour = tone(role).toVar();
    }

    lay(role: Role, share: Float): void
    {
        this.colour.assign(mix(this.colour, tone(role), share));
    }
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
function earth(terrain: Terrain, up: Vec3, relief: Relief, fields: Float, { closed, detail, footprint }: Pixel): GroundColour
{
    const { polarPower, polarCold, warmthSpread, coolingHeight, moistureBase, moistureSpread, dryBelt, coast } = earthClimate;
    const above = relief.height.sub(relief.level).toVar();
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
    const sunk = new Paint("beach");
    sunk.lay("shallowSea", exp(depth.div(-1.5)).oneMinus().mul(0.75).add(0.25));
    sunk.lay("deepSea", exp(depth.div(-220)).oneMinus());
    sunk.lay("abyss", exp(depth.div(-1500)).oneMinus());

    const land = new Paint("dryland");
    land.lay("savanna", smoothstep(0.26, 0.36, moisture));
    land.lay("grassland", smoothstep(0.42, 0.5, moisture));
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
    const shore = smoothstep(0.5, pixel.add(2.5), above).oneMinus().mul(clamp(float(2).div(pixel), 0, 1)).mul(sandy.mul(0.7)).mul(smoothstep(0.25, 0.42, length(relief.tilt)).oneMinus()).toVar();
    land.lay("beach", shore);
    const bare = steep.max(smoothstep(2600, 4200, altitude).mul(0.8)).toVar();
    land.lay("rock", bare);
    // Bare earth shows through thin turf in patches, more of it the drier and the steeper it is, and gravel lies below the rock.
    const near = features.scannedSoil ? smoothstep(80, 15, footprint).mul(bare.max(shore).oneMinus()).mul(soilLoaded).toVar() : float(0);
    const [worn, stony] = [float(0).toVar(), float(0).toVar()];
    if (features.scannedSoil)
    {
        If(near.greaterThan(0), () =>
        {
            // The scans' own heights fray the patches' edges. From the air only the broad ones show.
            const patches = relief.rough.mul(0.9).toVar();
            const fine = smoothstep(8, 2, footprint).toVar();
            If(fine.greaterThan(0), () => { patches.addAssign(valueNoise(detail.div(patch), detailPeriod / patch).value.mul(fine).mul(0.5)); });
            const lean = length(relief.tilt).toVar();
            const grown = forest.max(taiga).toVar();
            worn.assign(smoothstep(-0.12, 0.12, patches.sub(0.42).add(smoothstep(0.5, 0.25, moisture).mul(0.4)).add(lean.min(0.4).mul(0.6)).sub(grown.mul(0.5))));
            stony.assign(smoothstep(-0.1, 0.1, patches.negate().sub(0.55).sub(grown.mul(0.3)).add(smoothstep(0.2, 0.42, lean).mul(0.6)).add(tundra.mul(0.25))));
            land.lay("soil", worn.mul(near).mul(0.55));
            land.lay("gravel", stony.mul(near).mul(0.55));
        });
    }
    const snow = (features.snowyPeaks ? lieOfSnow(temperature, crease, relief.tilt, dot(relief.tilt, sunward(terrain, up))) : smoothstep(0.14, 0.05, temperature).mul(steep.mul(0.7).oneMinus())).toVar();
    if (!features.snowyPeaks) {land.lay("snow", snow);}
    const loose = bare.max(shore).oneMinus().toVar();
    const soil = features.scannedSoil ? {
        turf: loose.mul(worn.oneMinus()).mul(stony.oneMinus()), soil: loose.mul(worn).mul(stony.oneMinus()), gravel: loose.mul(stony),
        rock: bare, sand: features.snowyPeaks ? shore.mul(bare.oneMinus()) : shore.mul(bare.oneMinus()).max(snow),
    } : null;
    // By the trees' own climate, so the floor under them ends where they do and not at a crest, where the slope flips.
    const stands = canopy(smoothstep(...woods.forest, mild)).max(smoothstep(...woods.taiga.cold, temperature).mul(smoothstep(...woods.taiga.wet, mild)));
    const wooded = stands.mul(closed).mul(tundra.oneMinus()).mul(bare.oneMinus());

    const wet = smoothstep(pixel.mul(-0.5), pixel.mul(0.5).max(0.02), depth.sub(above.max(0))).toVar();
    const colour = mix(mix(land.colour, sunk.colour, wet), tone("seaIce"), ice).toVar();
    // Near the ground the shoreline is soft over the first metre and a half of water.
    const sea = smoothstep(pixel.mul(-0.5), pixel.mul(0.5).max(1.5), above.negate()).mul(ice.oneMinus()).toVar();
    return { colour, water: mix(above.negate(), float(-20), ice), sea, wooded, broad: smoothstep(0.42, 0.56, temperature), moisture, bed: land.colour, flat: sea, frozen: ice, snow: features.snowyPeaks ? snow.mul(wet.oneMinus()).mul(ice.oneMinus()).toVar() : float(0), soil, glow: null };
}

// Snow from a line of cold upwards, 0 to 1: it reaches further down in hollows and on slopes away
// from the midday sun, and slides off steep ones.
function lieOfSnow(temperature: Float, crease: Float, tilt: Vec3, facing: Float): Float
{
    const cold = float(0.2).sub(temperature).sub(crease.mul(0.12)).sub(facing.clamp(-1, 1).mul(0.08));
    return smoothstep(-0.04, 0.06, cold).mul(smoothstep(1.3, 0.6, length(tilt)));
}

// Ground on a body without water or woods.
function dry(colour: Vec3): GroundColour
{
    return { colour, water: float(-1000), sea: float(0), wooded: float(0), broad: float(0), moisture: float(0), bed: colour, flat: float(0), frozen: float(0), snow: float(0), soil: null, glow: null };
}

// The moon: light highlands, dark lava basins where the continent band is low, darker rock on
// steep slopes and bright fresh ground round the younger craters.
function moon(relief: Relief): GroundColour
{
    const paint = new Paint("moonHighland");
    paint.lay("moonMare", smoothstep(-0.12, -0.15, relief.land.add(relief.climate.mul(0.05)).add(relief.ridge.sub(0.63).mul(0.08))));
    paint.lay("moonRock", steepness(relief.tilt).mul(0.5));
    paint.lay("moonEjecta", relief.crater.max(0).mul(0.85));
    const shade = relief.crater.min(0).mul(0.25).add(relief.climate.mul(0.25)).add(1);
    return dry(paint.colour.mul(shade));
}

// The desert planet: rust-red sand, butterscotch dust on the high plains, pale dune crests, canyon
// walls banded by height with dark floors, bare rock on steep slopes and frost at the poles.
function desert(terrain: Terrain, up: Vec3, relief: Relief): GroundColour
{
    const { land, climate, dune, canyon, height } = relief;
    const steep = steepness(relief.tilt);
    const crease = relief.ridge.sub(0.63).toVar();
    const paint = new Paint("desertSand");
    paint.lay("desertDust", smoothstep(0, 0.3, land.add(climate.mul(0.12)).add(crease.mul(0.3))).mul(0.8));
    paint.lay("desertDust", smoothstep(0.1, 0.45, dune).mul(0.7));
    paint.lay("desertDark", smoothstep(-0.08, -0.3, land.add(climate.mul(0.15)).add(crease.mul(0.25))).mul(0.8));
    // Pale dust settles on the slopes away from the wind and is blown off those facing it.
    const lee = dot(relief.tilt, vec3(...wind)).toVar();
    paint.lay("desertDust", smoothstep(0.01, 0.2, lee).mul(0.5));
    paint.lay("desertRock", smoothstep(-0.01, -0.2, lee).mul(0.5));
    // Canyon walls in strata: rock and paler layers by height, plain where the layers are thinner than a pixel.
    const layered = smoothstep(120, 40, fwidth(height));
    const bands = sin(height.div(55).add(sin(height.div(230)).mul(2))).mul(0.5).mul(layered).add(0.5).toVar();
    const wall = steep.min(0.5).max(canyon.mul(steep)).toVar();
    paint.lay("desertRock", wall.mul(bands.mul(0.7).add(0.3)));
    paint.lay("desertStratum", wall.mul(canyon).mul(bands.oneMinus()).mul(0.6));
    paint.lay("desertDark", smoothstep(0.6, 1, canyon).mul(steep.oneMinus()));
    const lat = latitude(terrain, up).add(crease.mul(0.05)).add(climate.mul(0.03));
    paint.lay("desertFrost", smoothstep(0.936, 0.944, lat).mul(steep.mul(0.6).oneMinus()));
    return dry(paint.colour.mul(climate.mul(0.2).add(crease.mul(0.5)).add(1)));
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
function ice(terrain: Terrain, up: Vec3, relief: Relief, { detail, footprint }: Pixel): GroundColour
{
    const { land, climate, canyon, rough, ridge } = relief;
    const crease = ridge.sub(0.63).toVar();
    const steep = steepness(relief.tilt);
    const paint = new Paint("iceSheet");
    // Old ice, swept clear of snow by the wind.
    const swept = smoothstep(-0.05, 0.35, climate.add(crease.mul(0.7)).add(dot(relief.tilt, vec3(...wind)).mul(1.5))).toVar();
    paint.lay("iceShade", swept.mul(0.85));
    paint.lay("iceBlue", smoothstep(0.25, 0.6, climate.sub(land.mul(0.6)).add(rough.mul(0.3))).mul(0.4));
    paint.lay("iceRock", smoothstep(0.45, 0.95, steep).mul(canyon.oneMinus()).mul(smoothstep(-0.05, 0.2, crease.add(climate.mul(0.2)))).mul(0.85));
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
    return { ...dry(mix(paint.colour.mul(climate.mul(0.06).add(1)), floes.colour, drifting).toVar()), flat: frozen };
}

/** How bright the hottest lava is, on the scale of a sunlit white ground's 1. */
const lavaPower = 2.6;

// The volcanic world: black basalt, paler where ash lies and rusty or yellow with sulphur round
// where it steams, and lava in the channels and basins: dark plates with the glow between them,
// which also lights the channels' walls. A road across it lies on ground of its own.
function volcanic(terrain: Terrain, up: Vec3, relief: Relief, { detail, footprint, natural }: Pixel): GroundColour
{
    const { land, climate, rough, ridge } = relief;
    const canyon = relief.canyon.mul(natural).toVar();
    const crease = ridge.sub(0.63).toVar();
    const steep = steepness(relief.tilt);
    const paint = new Paint("basalt");
    paint.lay("basaltPale", smoothstep(-0.1, 0.5, climate.add(land.mul(0.7)).add(crease.mul(0.5))).mul(0.75));
    paint.lay("basaltRust", smoothstep(0.1, 0.5, climate.negate().add(crease.mul(0.8)).add(rough.mul(0.4))).mul(0.7));
    paint.lay("sulphur", smoothstep(0.34, 0.62, climate.sub(crease.mul(0.9)).add(rough.mul(0.5))).mul(steep.oneMinus()).mul(0.75));
    paint.lay("basalt", steep.mul(0.7));

    const pool = filled(terrain, relief);
    const molten = smoothstep(0.86, 0.97, canyon).max(pool).toVar();
    const heat = float(0).toVar();
    If(molten.greaterThan(0), () => { heat.assign(lavaHeat({ up, detail, footprint })); });
    const colour = mix(paint.colour, tone("lavaCrust"), molten.max(smoothstep(0.1, 0.8, canyon).mul(0.8)));
    const burning = mix(tone("lavaDeep"), tone("lavaBright"), heat.mul(heat)).mul(heat.mul(heat).mul(lavaPower).add(heat.mul(0.35)).add(0.03));
    // The walls catch the glow from below, the more the nearer they are to it.
    const walls = tone("lavaDeep").mul(canyon.mul(canyon).mul(0.16));
    return { ...dry(colour.toVar()), flat: pool, glow: mix(walls, burning, molten).toVar() };
}

/** What else a pixel's colour may need: its place in the detail noise, the metres it covers, the share of the natural ground that earthworks left, and how closed a forest is there, 0 in a glade to 1. */
interface Pixel {
    detail: Vec3;
    footprint: Float;
    natural: Float;
    closed: Float;
}

/** A pixel's ground colour by its body's kind; `fields` is the home planet's second climate field. */
export function groundColour(terrain: Terrain, up: Vec3, relief: Relief, fields: Float, pixel: Pixel): GroundColour
{
    if (terrain.kind === "ice") {return ice(terrain, up, relief, pixel);}
    if (terrain.kind === "volcanic") {return volcanic(terrain, up, relief, pixel);}
    if (terrain.kind === "moon") {return moon(relief);}
    if (terrain.kind === "desert") {return desert(terrain, up, relief);}
    return earth(terrain, up, relief, fields, pixel);
}
