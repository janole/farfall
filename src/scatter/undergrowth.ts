import { features } from "../features.ts";
import { barrenAt } from "../soil-types.ts";
import { canopyAt } from "../stands.ts";
import type { Terrain } from "../terrain.ts";
import { fieldAt, smoothstep } from "../terrain.ts";
import type { ScatterLayer, Spot } from "./layers.ts";
import { woodland } from "./trees.ts";

// What covers the ground near the camera on the home planet: patches of grass on grassland and in
// glades, bilberry under the trees and straw where it is dry. No three.js.

/** The kinds, in the order src/scatter/undergrowth-look.ts makes their shapes. */
export const undergrowthKinds = ["grass", "bilberry", "straw"] as const;

/** Colonies of one kind and the gaps between them are about this wide, in metres. */
const colonySize = 14;
/** Where the noise for them starts among the terrain's offsets, after the trees'. */
const colonySalt = 28;

function colony(terrain: Terrain, at: Spot["at"]): number
{
    return fieldAt(terrain, ...at, terrain.radius / colonySize, colonySalt);
}

function cover(terrain: Terrain, at: Spot["at"]): number
{
    return 0.35 + 0.65 * smoothstep(-0.35, 0.1, colony(terrain, at));
}

function density(terrain: Terrain, { at, steepness, biome, cleared }: Spot): number
{
    if (!biome) {return 0;}
    const { temperature, moisture } = biome;
    // Dry ground is bare between its tufts, and nothing grows in the snow.
    const grown = 0.12 + 0.88 * smoothstep(0.28, 0.46, moisture);
    // The crowns leave less light under them.
    const light = (1 - 0.3 * woodland(biome) * canopyAt(terrain, at)) * (features.soilTypes ? 1 - barrenAt(terrain, at, steepness, temperature, moisture, woodland(biome)) : 1);
    return grown * light * (features.snowyPeaks ? smoothstep(0.18, 0.3, temperature) : smoothstep(0.12, 0.28, temperature)) * (1 - cleared) * (1 - smoothstep(0.5, 0.9, steepness)) * cover(terrain, at);
}

/** Grass and low plants on the home planet, in patches a couple of metres wide that lie on the slope. */
export const undergrowth: ScatterLayer = {
    seed: 0x67_72_61_73,
    classes: [{ radius: [1.1, 1.6], tile: 57, share: 1 }],
    shapes: undergrowthKinds.length,
    rest: 0,
    rings: { near: 10, mid: 34, card: 95 },
    casts: { within: 0, radii: 0 },
    foundOn: ({ kind }) => kind === "earth",
    cover,
    density,
    place: (terrain, spot, { roll, tint }) =>
    {
        const { temperature = 0, moisture = 0 } = spot.biome ?? {};
        const shaded = spot.biome ? woodland(spot.biome) * canopyAt(terrain, spot.at) : 0;
        const dry = smoothstep(0.46, 0.34, moisture);
        return {
            shape: roll < dry ? 2 : roll < 0.75 * shaded ? 1 : 0,
            size: 1,
            sunk: 0,
            lean: 1,
            frost: smoothstep(0.26, 0.14, temperature),
            tint,
        };
    },
};
