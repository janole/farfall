import type { Biome } from "../surface.ts";
import { woods } from "../surface.ts";
import type { Terrain } from "../terrain.ts";
import { fieldAt, smoothstep } from "../terrain.ts";
import type { ScatterLayer, Spot } from "./layers.ts";

// Where trees stand: thick where the climate makes forest or taiga, open at glades, ending at a
// treeline by cold and at slopes too steep to hold soil, in groves on grassland and one by one on
// the savanna. Kinds go by climate and keep together in stands. No three.js.

/** The kinds of tree, and how many shapes each comes in; src/scatter/tree-look.ts grows them in this order. */
export const treeKinds = [["pine", 2], ["spruce", 2], ["birch", 2], ["oak", 2], ["acacia", 1]] as const;
/** A kind of tree. */
export type TreeKind = typeof treeKinds[number][0];

/** Glades are about this far apart, stands of one kind this wide, in metres. */
const [gladeSize, standSize] = [420, 700];
/** Where the noise for them starts among the terrain's offsets, after the rocks'. */
const [gladeSalt, standSalt] = [16, 20];

/** How closed the woods are at a unit direction, 0 in a glade to 1. */
export function canopyAt(terrain: Terrain, at: Spot["at"]): number
{
    return smoothstep(-0.36, -0.2, fieldAt(terrain, ...at, terrain.radius / gladeSize, gladeSalt));
}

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
    const closed = cover(terrain, at);
    return Math.max(woodland(biome) * closed, groves(biome, closed)) * (1 - cleared) * (1 - smoothstep(0.55, 0.95, steepness));
}

/** How much of each kind grows in a climate. */
function mixture({ temperature, moisture }: Biome): Record<TreeKind, number>
{
    const cold = smoothstep(0.56, 0.4, temperature);
    const dry = smoothstep(0.5, 0.4, moisture) * (1 - cold);
    const mild = (1 - cold) * (1 - dry);
    return {
        pine: 0.8 * cold + 0.3 * mild * smoothstep(0.85, 0.65, temperature),
        spruce: 1.2 * cold,
        birch: 0.35 * cold + 0.4 * mild * smoothstep(0.95, 0.75, temperature),
        oak: mild,
        acacia: dry,
    };
}

// Picks a shape: the kinds' shares, each raised or lowered by its own noise so that stands form.
function shapeAt(terrain: Terrain, { at, biome }: Spot, roll: number): number
{
    if (!biome) {return 0;}
    const shares = mixture(biome);
    const weights = treeKinds.map(([kind], n) => shares[kind] && shares[kind] * Math.exp(4 * fieldAt(terrain, ...at, terrain.radius / standSize, standSalt + n)));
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
        { radius: [9, 14], tile: 460, share: 1 },
        { radius: [4.5, 8], tile: 230, share: 0.8 },
        { radius: [1.2, 2.6], tile: 115, share: 0.22 },
    ],
    shapes: treeKinds.reduce((sum, [, shapes]) => sum + shapes, 0),
    rest: 0.92,
    rings: { near: 5, mid: 19, card: 280 },
    casts: { within: 320, radii: 20 },
    foundOn: ({ kind }) => kind === "earth",
    cover,
    density,
    place: (terrain, spot, roll) => ({
        shape: shapeAt(terrain, spot, roll),
        // Lower towards the treeline.
        size: 0.45 + 0.55 * smoothstep(0.24, 0.42, spot.biome?.temperature ?? 0),
        sunk: 0.02 * Math.min(1, spot.steepness),
        lean: 0,
        frost: spot.biome ? 0.7 * smoothstep(0.27, 0.18, spot.biome.temperature) : 0,
    }),
};
