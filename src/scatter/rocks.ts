import { features } from "../features.ts";
import { barrenAt, stoneAt } from "../soil-types.ts";
import type { Terrain } from "../terrain.ts";
import { fieldAt, riftAt, smoothstep } from "../terrain.ts";
import type { ScatterLayer, Spot } from "./layers.ts";

// Where rocks lie: thick under steep and high ground, in the cold and in the dry, thin in grass and
// forest, everywhere gathered into fields with clear ground between them, and cleared away round settlements. Cliffs are left bare, as
// nothing rests on them. No three.js.

/** Rock fields and the gaps between them are about this wide, in metres. */
const fieldSize = 900;
/** Where the noise for the fields starts among the terrain's offsets, after those of the climate. */
const fieldSalt = 12;

function homeDensity(terrain: Terrain, { at, steepness, height, biome }: Spot): number
{
    if (!biome) {return 0;}
    const { temperature, moisture } = biome;
    const dry = 1 - smoothstep(0.3, 0.5, moisture);
    const cold = smoothstep(0.4, 0.2, temperature);
    const ice = smoothstep(0.1, 0.02, temperature);
    const bare = 0.07 + 0.25 * dry + 0.4 * cold + 0.4 * smoothstep(1600, 3200, height) + 0.55 * smoothstep(0.18, 0.5, steepness);
    const strewn = features.soilTypes ? 0.35 * barrenAt(terrain, at, steepness, temperature, moisture, 0) * smoothstep(0.1, 0.36, steepness) : 0;
    return (bare + strewn) * (1 - 0.8 * ice);
}

// The fields and the gaps between them, whatever the ground is like.
function cover(terrain: Terrain, at: Spot["at"]): number
{
    return Math.min(1, 0.12 + 1.1 * smoothstep(-0.25, 0.4, fieldAt(terrain, ...at, terrain.radius / fieldSize, fieldSalt)));
}

// On ground without a climate, by how steep it is; few stick out of the ice, and none swim on lava.
function bareDensity(terrain: Terrain, { at, steepness }: Spot): number
{
    if (terrain.kind === "moon") {return 0.4;}
    const steep = smoothstep(0.15, 0.45, steepness);
    if (terrain.kind === "ice") {return 0.06 + 0.5 * steep;}
    if (terrain.kind === "volcanic" && riftAt(terrain, ...at) > 0.5) {return 0;}
    return 0.35 + 0.6 * steep;
}

function density(terrain: Terrain, spot: Spot): number
{
    const bare = terrain.kind === "earth" ? homeDensity(terrain, spot) : bareDensity(terrain, spot);
    return Math.min(1, bare) * (1 - spot.cleared) * cover(terrain, spot.at) * (1 - smoothstep(0.8, 1.2, spot.steepness));
}

const shapes = 4;
/** How many rock types a planet has; a rock's tint carries its own as well. */
export const stoneKinds = 4;

/** Boulders and stones on every planet, in four shapes. */
export const rocks: ScatterLayer = {
    seed: 0x72_6f_63_6b,
    classes: [
        { radius: [0.4, 1.2], tile: 230, share: 1 },
        { radius: [1.2, 4], tile: 460, share: 1 },
        { radius: [4, 14], tile: 1840, share: 1 },
    ],
    shapes,
    // Rocks are wider than they are tall.
    rest: 0.7,
    rings: { near: 42, mid: 200, card: 700 },
    casts: { within: 900, radii: 260 },
    foundOn: ({ kind }) => kind !== "gas",
    cover,
    density,
    place: (terrain, { at, steepness, biome }, { roll, tint }) => ({
        shape: Math.floor(roll * shapes),
        size: 1,
        sunk: 0.45 + 0.35 * Math.min(1, steepness),
        lean: 1,
        frost: biome ? 1 - (features.snowyPeaks ? smoothstep(0.15, 0.25, biome.temperature) : smoothstep(0.05, 0.16, biome.temperature)) : terrain.kind === "ice" ? 0.8 : 0,
        // The colour of the rock it lies on, and its own shade.
        tint: ((features.soilTypes ? stoneAt(terrain, at, roll * 97 % 1) : 0) + Math.min(tint, 0.99)) / stoneKinds,
    }),
};
