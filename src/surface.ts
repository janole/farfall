import type { Terrain } from "./terrain.ts";
import { fieldAt, smoothstep } from "./terrain.ts";

// What the worker knows of a body's climate at a vertex: one or two smooth noise fields by kind of
// body, too broad to need more than a vertex. The ground shader turns them into colours per pixel,
// together with the height, the slope and the latitude (src/ground-colour.ts).

/** From this quadtree level down, what colours the ground comes from the octaves this level shows well, so it doesn't change between levels. */
export const colourLevel = 10;

/**
 * How much the detail band's hills shift the first climate field, so its borders are ragged down to
 * a pixel: the worker adds the share from the octaves its vertices carry, the shader the rest.
 */
export const climateRoughness = 0.5;

/** The climate fields at a unit direction, each about -1 to 1, written into out: moisture and warmth on the home planet, elsewhere only mottling. */
export function climateAt(terrain: Terrain, x: number, y: number, z: number, rough: number, out: number[]): void
{
    const earth = terrain.kind === "earth";
    out[0] = fieldAt(terrain, x, y, z, earth ? 2.5 : 6, earth ? 8 : 4) + climateRoughness * rough;
    if (earth) {out[1] = fieldAt(terrain, x, y, z, 5, 4);}
}

/**
 * The home planet's climate from its fields, latitude and altitude, shared by the ground shader and
 * biomeAt: warmth falls towards the poles and with height, moisture is lower in a belt of
 * subtropics (a sine of latitude and its width) and higher near the coast.
 */
export const earthClimate = {
    polarPower: 10,
    polarCold: 1.3,
    warmthSpread: 0.08,
    coolingHeight: 4500,
    moistureBase: 0.62,
    moistureSpread: 0.7,
    dryBelt: { at: 0.42, width: 0.16, amount: 0.22 },
    coast: { height: 400, amount: 0.12 },
} as const;

/**
 * Where the home planet is wooded, as the edges of smoothsteps: forest by moisture, taiga where it is
 * cold and not dry, and tundra where it is too cold for either. The ground shader colours by them
 * and trees stand by them.
 */
export const woods = {
    forest: [0.57, 0.66],
    taiga: { cold: [0.5, 0.38], wet: [0.38, 0.47] },
    tundra: [0.29, 0.2],
} as const;

/** The home planet's temperature and moisture at a point, on the scale the ground shader picks biomes by: snow below 0.1, forest above 0.6 moisture. */
export interface Biome {
    temperature: number;
    moisture: number;
}

/** The biome at a unit direction and an altitude above the sea, without the ragged edges the shader adds from the hills. */
export function biomeAt(terrain: Terrain, x: number, y: number, z: number, altitude: number): Biome
{
    const { polarPower, polarCold, warmthSpread, coolingHeight, moistureBase, moistureSpread, dryBelt, coast } = earthClimate;
    const fields = [0, 0];
    climateAt(terrain, x, y, z, 0, fields);
    const latitude = Math.abs(x * terrain.axis[0] + y * terrain.axis[1] + z * terrain.axis[2]);
    const warmth = 1 - polarCold * latitude ** polarPower + warmthSpread * (fields[1] ?? 0);
    const belt = (latitude - dryBelt.at) / dryBelt.width;
    const wet = coast.amount * (1 - smoothstep(0, coast.height, altitude));
    return {
        temperature: warmth - Math.max(0, altitude) / coolingHeight,
        moisture: moistureBase + moistureSpread * (fields[0] ?? 0) - dryBelt.amount * Math.exp(-belt * belt) + wet,
    };
}
