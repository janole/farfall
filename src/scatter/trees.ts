import { features } from "../features.ts";
import { barrenAt } from "../soil-types.ts";
import type { Stand } from "../stands.ts";
import { canopyAt, standAt } from "../stands.ts";
import type { Biome } from "../surface.ts";
import { woods } from "../surface.ts";
import type { Terrain } from "../terrain.ts";
import { fieldAt, smoothstep } from "../terrain.ts";
import type { ScatterLayer, Spot } from "./layers.ts";

// Where trees stand: thick where the climate makes forest or taiga, open at glades, ending at a
// treeline by cold and at slopes too steep to hold soil, in groves on grassland and one by one on
// the savanna. Kinds go by climate and keep together in stands, which also differ in age: young ones
// are low and even, old ones tall with giants above the rest and gaps where one has fallen. Towards a
// glade the forest gets lower. No three.js.

/** The kinds of tree, and how many shapes each comes in; src/scatter/tree-look.ts grows them in this order. */
export const treeKinds = [["pine", 2], ["spruce", 2], ["birch", 2], ["oak", 2], ["acacia", 1]] as const;
/** A kind of tree. */
export type TreeKind = typeof treeKinds[number][0];

/** Stands of one kind are about this wide, and the clumps trees gather in, in metres. */
const [standSize, clumpSize] = [700, 38];
/** The radius most trees stay within in a young stand and in an old one, in metres. */
const [youngRoof, oldRoof] = [7.5, 14];
/** How large the giants are, and from what radius on a tree may be one. */
const giants = { from: 8, least: 14, most: 16 } as const;
/** Where the noise for them starts among the terrain's offsets, after the glades'. */
const [standSalt, clumpSalt] = [20, 40];

/** How much of the ground the climate gives to woods, 0 to 1. */
export function woodland({ temperature, moisture }: Biome): number
{
    const taiga = smoothstep(...woods.taiga.cold, temperature) * smoothstep(...woods.taiga.wet, moisture);
    return Math.max(smoothstep(...woods.forest, moisture), taiga) * (1 - smoothstep(...woods.tundra, temperature));
}

// The scattered trees of open country, thicker the wetter it is: groves on grassland, single trees on the savanna.
function groves({ temperature, moisture }: Biome, closed: number): number
{
    const grassland = smoothstep(0.42, 0.55, moisture) * 0.12;
    const savanna = smoothstep(0.27, 0.36, moisture) * 0.03;
    return Math.max(grassland, savanna) * closed * smoothstep(0.3, 0.42, temperature);
}

function cover(terrain: Terrain, at: Spot["at"]): number
{
    return 0.85 * canopyAt(terrain, at);
}

function density(terrain: Terrain, { at, steepness, biome, cleared }: Spot): number
{
    if (!biome) {return 0;}
    const clumped = smoothstep(-0.45, -0.15, fieldAt(terrain, ...at, terrain.radius / clumpSize, clumpSalt));
    const closed = cover(terrain, at) * (0.35 + 0.65 * clumped);
    const grown = Math.max(woodland(biome) * closed, groves(biome, closed)) * (1 - cleared) * (1 - smoothstep(0.55, 0.95, steepness));
    return features.soilTypes && grown > 0 ? grown * (1 - barrenAt(terrain, at, steepness, biome.temperature, biome.moisture, woodland(biome))) : grown;
}

/** How much of each kind grows in a climate. */
function mixture({ temperature, moisture }: Biome, { age }: Stand): Record<TreeKind, number>
{
    const cold = smoothstep(0.56, 0.4, temperature);
    const dry = smoothstep(0.5, 0.4, moisture) * (1 - cold);
    const mild = (1 - cold) * (1 - dry);
    return {
        pine: 0.8 * cold + 0.3 * mild * smoothstep(0.85, 0.65, temperature),
        spruce: 1.2 * cold,
        // The first to grow back.
        birch: (0.3 * cold + 0.4 * mild * smoothstep(0.95, 0.75, temperature)) * (0.25 + 2.2 * smoothstep(0.6, 0.15, age)),
        oak: mild,
        acacia: dry,
    };
}

// Picks a shape: the kinds' shares, each raised or lowered by its own noise so that stands form.
function shapeAt(terrain: Terrain, { at, biome }: Spot, stand: Stand, roll: number): number
{
    if (!biome) {return 0;}
    const shares = mixture(biome, stand);
    const weights = treeKinds.map(([kind], n) => shares[kind] && shares[kind] * Math.exp(8 * fieldAt(terrain, ...at, terrain.radius / standSize, standSalt + n)));
    let left = roll * weights.reduce((sum, weight) => sum + weight, 0);
    let first = 0;
    for (const [n, [, shapes]] of treeKinds.entries())
    {
        const weight = weights[n] ?? 0;
        if (left < weight) {return first + Math.min(shapes - 1, Math.floor(left / weight * shapes));}
        left -= weight;
        first += shapes;
    }
    return first - 1;
}

/** Trees on the home planet, from saplings to old ones; a tree is about 1.9 radii tall. */
export const trees: ScatterLayer = {
    seed: 0x74_72_65_65,
    // Biggest first, as they are seen from furthest.
    classes: [
        { radius: [8, 16], tile: 460, share: 1 },
        { radius: [4.5, 8], tile: 230, share: 0.95 },
        { radius: [1.2, 2.6], tile: 115, share: 0.3 },
    ],
    shapes: treeKinds.reduce((sum, [, shapes]) => sum + shapes, 0),
    rest: 0.92,
    rings: { near: 5, mid: 19, card: 280 },
    casts: { within: 320, radii: 20 },
    foundOn: ({ kind }) => kind === "earth",
    cover,
    density,
    place: (terrain, spot, { radius, roll, tint }) =>
    {
        const { temperature = 0, moisture = 0 } = spot.biome ?? {};
        const stand = standAt(terrain, ...spot.at, 0);
        // The roof of leaves is low in young stands and towards a glade; one tree in some breaks through an old one's.
        const roof = (youngRoof + (oldRoof - youngRoof) * stand.age) * (0.6 + 0.4 * stand.inside);
        const giant = radius >= giants.from && tint * 97 % 1 < 0.07 * stand.age * stand.inside;
        const grown = giant ? giants.least + (giants.most - giants.least) * roll : Math.min(radius, roof * (0.72 + 0.28 * Math.min(1, radius / giants.from - 1)));
        return {
            shape: shapeAt(terrain, spot, stand, roll),
            // Lower towards the treeline.
            size: grown / radius * (0.45 + 0.55 * smoothstep(0.24, 0.42, temperature)),
            sunk: 0.02 * Math.min(1, spot.steepness),
            lean: 0,
            frost: 0.7 * smoothstep(0.27, 0.18, temperature),
            // Dry slopes are paler than damp hollows.
            tint: Math.min(1, Math.max(0, stand.tone + 0.24 * (tint - 0.5) + 0.4 * (0.75 - moisture))),
        };
    },
};
