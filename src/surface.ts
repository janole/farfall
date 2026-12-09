import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Terrain } from "./terrain.ts";
import { fieldAt } from "./terrain.ts";

// The colour of a body's ground, worked out per vertex in the worker from the height, the slope,
// the latitude and noise fields for climate. Each kind of body has its own rules over its own
// palette roles: an Earth-like planet gets seas tinted by their depth, beaches, biomes by
// temperature and moisture, snow on the peaks and ice caps at the poles; the moon grey highlands,
// dark basins and bright crater rims; the desert planet red sand, pale dunes, banded canyon walls
// and frost at the poles. The ground shader in src/ground.ts adds detail below a vertex's spacing.

/** What the height function found at a point besides the height, for colouring it. */
export interface Features {
    /** The continent band, about -1 to 1: low basins to high land. */
    land: number;
    /** How sharp a mountain crest is there, 0 to 1. */
    crest: number;
    /** Bright fresh ground round young craters, 0 to 1, or dark crater floors below 0. */
    crater: number;
    /** How deep in a canyon, 0 to 1. */
    canyon: number;
    /** Dune height, about -0.5 to 0.5 at a crest. */
    dune: number;
}

/** From this quadtree level down, colours come from the ground at this level's spacing, so they don't change between levels. */
export const colourLevel = 10;

/** The water attribute on bodies without a sea: deep below any shoreline. */
const dry = -1000;

// Palette roles as linear-light RGB for vertex colours: three.js treats palette colours as sRGB
// and vertex colours as linear.
function linear(role: Role): readonly number[]
{
    const hex = color(role);
    const channel = (shift: number): number =>
    {
        const c = (hex >> shift & 255) / 255;
        return c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return [channel(16), channel(8), channel(0)];
}

const tones = new Map<Role, readonly number[]>();

function tone(role: Role): readonly number[]
{
    let rgb = tones.get(role);
    if (!rgb) {tones.set(role, rgb = linear(role));}
    return rgb;
}

function set(out: number[], role: Role): void
{
    out.splice(0, 3, ...tone(role));
}

function mix(out: number[], role: Role, t: number): void
{
    const rgb = tone(role);
    for (let i = 0; i < 3; i++) {out[i] = (out[i] ?? 0) + ((rgb[i] ?? 0) - (out[i] ?? 0)) * t;}
}

function scale(out: number[], factor: number): void
{
    for (let i = 0; i < 3; i++) {out[i] = (out[i] ?? 0) * factor;}
}

function smoothstep(edge0: number, edge1: number, x: number): number
{
    const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
}

// How steep, 0 to 1, from a slope (0 flat, 1 a vertical wall): bare rock shows from about 25°.
function steepness(slope: number): number
{
    return smoothstep(0.08, 0.2, slope);
}

/** The sine of the latitude at a unit direction, measured from a body's spin axis; 0 at the equator, 1 at the poles. */
function latitude(terrain: Terrain, d: readonly number[]): number
{
    const [ax, ay, az] = terrain.axis;
    return Math.abs((d[0] ?? 0) * ax + (d[1] ?? 0) * ay + (d[2] ?? 0) * az);
}

// The Earth-like planet. Temperature falls towards the poles and with height; moisture is a noise
// field, drier in the subtropics. Below sea level the colour is the water's, tinted by depth over
// the sea floor; where the sea is cold enough it freezes into ice.
function earth(terrain: Terrain, d: readonly number[], height: number, slope: number, out: number[]): number
{
    const [x = 0, y = 0, z = 0] = d;
    const sea = terrain.seaLevel ?? 0;
    const above = height - sea;
    const lat = latitude(terrain, d);
    const warmth = 1 - 1.3 * lat ** 10 + 0.08 * fieldAt(terrain, x, y, z, 5, 4);
    const temperature = warmth - Math.max(0, above) / 4500;
    const subtropics = Math.exp(-(((lat - 0.42) / 0.16) ** 2));
    const moisture = 0.62 + 0.7 * fieldAt(terrain, x, y, z, 2.5, 8) - 0.22 * subtropics + 0.12 * (1 - smoothstep(0, 400, above));
    const steep = steepness(slope);

    // Ice where it is cold enough, over the sea as well as the land, with a ragged edge.
    const ice = smoothstep(0.14, 0.06, warmth + 0.05 * fieldAt(terrain, x, y, z, 14, 12));
    if (above < 0)
    {
        const depth = -above;
        set(out, "beach");
        mix(out, "seaFloor", smoothstep(0, 80, depth));
        mix(out, "shallowSea", 1 - Math.exp(-depth / 4));
        mix(out, "deepSea", 1 - Math.exp(-depth / 220));
        mix(out, "abyss", 1 - Math.exp(-depth / 1500));
        mix(out, "seaIce", ice);
        return ice > 0.5 ? -20 : depth;
    }

    set(out, "dryland");
    mix(out, "savanna", smoothstep(0.24, 0.38, moisture));
    mix(out, "grassland", smoothstep(0.4, 0.52, moisture));
    mix(out, "forest", smoothstep(0.56, 0.7, moisture));
    mix(out, "taiga", smoothstep(0.55, 0.35, temperature) * smoothstep(0.35, 0.5, moisture));
    mix(out, "tundra", smoothstep(0.32, 0.18, temperature));
    mix(out, "beach", (1 - smoothstep(0.5, 2.5, above)) * (1 - smoothstep(0.03, 0.08, slope)));
    mix(out, "rock", Math.max(steep, smoothstep(2600, 4200, above) * 0.8));
    mix(out, "snow", smoothstep(0.2, 0, temperature) * (1 - 0.7 * steep));
    mix(out, "seaIce", ice);
    return -above;
}

// The moon: light highlands, dark lava basins where the continent band is low, darker rock on
// steep slopes and bright fresh ground round the younger craters.
function moon(features: Features, slope: number, out: number[]): number
{
    set(out, "moonHighland");
    mix(out, "moonMare", smoothstep(-0.1, -0.18, features.land));
    mix(out, "moonRock", steepness(slope) * 0.8);
    mix(out, "moonEjecta", Math.max(0, features.crater));
    scale(out, 1 + 0.35 * Math.min(0, features.crater));
    return dry;
}

// The desert planet: rust-red sand, butterscotch dust on the high plains, pale dune crests, canyon
// walls banded by height with dark floors, bare rock on steep slopes and frost at the poles.
function desert(terrain: Terrain, d: readonly number[], height: number, slope: number, features: Features, out: number[]): number
{
    const [x = 0, y = 0, z = 0] = d;
    const steep = steepness(slope);
    set(out, "desertSand");
    mix(out, "desertDust", smoothstep(0, 0.35, features.land) * 0.8);
    mix(out, "desertDust", smoothstep(0.1, 0.45, features.dune) * 0.7);
    mix(out, "desertDark", smoothstep(-0.05, -0.4, features.land + 0.15 * fieldAt(terrain, x, y, z, 6, 4)) * 0.9);
    // Canyon walls in strata: rock and paler layers by height.
    const bands = 0.5 + 0.5 * Math.sin(height / 55 + 2 * Math.sin(height / 230));
    const wall = Math.max(Math.min(steep, 0.5), features.canyon * steep);
    mix(out, "desertRock", wall * (0.3 + 0.7 * bands));
    mix(out, "desertStratum", wall * features.canyon * 0.6 * (1 - bands));
    mix(out, "desertDark", smoothstep(0.6, 1, features.canyon) * (1 - steep));
    const lat = latitude(terrain, d) + 0.03 * fieldAt(terrain, x, y, z, 8, 0);
    mix(out, "desertFrost", smoothstep(0.93, 0.96, lat) * (1 - 0.6 * steep));
    scale(out, 1 - 0.06 * features.crest);
    return dry;
}

/** A vertex's colour, written into out, and how deep the water over it is in metres (negative on land and ice). */
export function surfaceColour(terrain: Terrain, d: readonly number[], height: number, slope: number, features: Features, out: number[]): number
{
    if (terrain.kind === "moon") {return moon(features, slope, out);}
    if (terrain.kind === "desert") {return desert(terrain, d, height, slope, features, out);}
    return earth(terrain, d, height, slope, out);
}
