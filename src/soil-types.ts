import type { Role } from "./palette.ts";
import type { Terrain } from "./terrain.ts";
import { fieldAt, smoothstep } from "./terrain.ts";

// What the ground is made of from place to place (the `soilTypes` feature): a field of rock types
// some tens of kilometres wide, which colours rock, soil and sand, and patches of some hundred
// metres, by which one surface type gives way to another. The worker hands both to the ground shader
// (src/ground-colour.ts), and what stands on the ground (src/scatter/) asks for the same here, so
// boulders have the colour of the rock under them and nothing grows on scree. No three.js.

/** One type of rock: its own colour, the soil's on it and that of the sand it wears down to. */
export interface Stone {
    rock: Role;
    soil: Role;
    sand: Role;
    /** How much its cliffs show layers, 0 to 1. */
    layered: number;
}

/** A planet's rock types: the one that lies wherever no other does, then those that take its place by the first field's highs and lows and by the second's highs. */
export type Stones = readonly [Stone, Stone, Stone, Stone];

const granite: Stone = { rock: "granite", soil: "soil", sand: "beach", layered: 0 };
const sandstone: Stone = { rock: "sandstone", soil: "sandstoneSoil", sand: "sandstoneSand", layered: 1 };
const limestone: Stone = { rock: "limestone", soil: "limestoneSoil", sand: "limestoneSand", layered: 0.7 };
const darkBasalt: Stone = { rock: "darkBasalt", soil: "basaltSoil", sand: "basaltSand", layered: 0.2 };

/** Every planet's set of rock types; the ocean world's islands are volcanoes and reefs. */
export const stoneSets = {
    home: [granite, sandstone, limestone, darkBasalt],
    ocean: [darkBasalt, limestone, { rock: "tuff", soil: "tuffSoil", sand: "tuffSand", layered: 0.6 }, granite],
    moon: [
        { rock: "moonRock", soil: "moonMare", sand: "moonHighland", layered: 0 },
        { rock: "moonWarmRock", soil: "moonWarmMare", sand: "moonWarmDust", layered: 0 },
        { rock: "moonBlueRock", soil: "moonBlueMare", sand: "moonBlueDust", layered: 0 },
        { rock: "moonPaleRock", soil: "moonMare", sand: "moonPaleDust", layered: 0 },
    ],
    desert: [
        { rock: "desertRock", soil: "desertDark", sand: "desertSand", layered: 0 },
        { rock: "ochreRock", soil: "ochreDark", sand: "ochreSand", layered: 0 },
        { rock: "ironRock", soil: "ironDark", sand: "ironSand", layered: 0 },
        { rock: "paleRock", soil: "paleDark", sand: "paleSand", layered: 0 },
    ],
    ice: [
        { rock: "iceRock", soil: "iceShade", sand: "iceSheet", layered: 0 },
        { rock: "iceDarkRock", soil: "iceGrey", sand: "iceDusty", layered: 0 },
        { rock: "iceRustRock", soil: "iceShade", sand: "iceWarm", layered: 0 },
        { rock: "iceRock", soil: "iceAzure", sand: "iceClear", layered: 0 },
    ],
    volcanic: [
        { rock: "basalt", soil: "basaltRust", sand: "basaltPale", layered: 0 },
        { rock: "basaltBrown", soil: "basaltRed", sand: "ashBrown", layered: 0 },
        { rock: "obsidian", soil: "basaltRust", sand: "ashBlue", layered: 0 },
        { rock: "basalt", soil: "basaltOchre", sand: "ashPale", layered: 0 },
    ],
} as const satisfies Record<string, Stones>;

/** A planet's set of rock types by name. */
export type StoneSet = keyof typeof stoneSets;

/** How wide a country of one rock is, and a patch of one surface, in metres. */
const [stoneSize, patchSize] = [45_000, 420];
/** The octaves of the rock types' noise, down to some hundred metres, and how much finer ones count: enough for ragged borders. */
const [stoneOctaves, stoneGain] = [7, 0.62];
/** Where their noise starts among the terrain's offsets: between those of the shapes and the climate. */
const [firstSalt, secondSalt, patchSalt] = [0, -4, -12];

/** From where on a field gives its rock type, and how wide the border is; the patches fray it. */
export const stoneBorder = { first: 0.1, second: 0.16, width: 0.025, fray: 0.08 } as const;

/** The two fields of rock types and the field of patches at a unit direction, each about -0.5 to 0.5, without what is too fine for a spacing in metres; written into out. */
export function soilFieldsAt(terrain: Terrain, x: number, y: number, z: number, spacing: number, out: number[]): void
{
    out[0] = fieldAt(terrain, x, y, z, terrain.radius / stoneSize, firstSalt, spacing, stoneOctaves, stoneGain);
    out[1] = fieldAt(terrain, x, y, z, terrain.radius / stoneSize, secondSalt, spacing, stoneOctaves, stoneGain);
    out[2] = patchAt(terrain, x, y, z, spacing);
}

function patchAt(terrain: Terrain, x: number, y: number, z: number, spacing: number): number
{
    return fieldAt(terrain, x, y, z, terrain.radius / patchSize, patchSalt, spacing, 4, 0.42);
}

const fields = [0, 0, 0];

/** The rock type at a unit direction, as its place in the planet's set; near a border `roll`, from 0 to 1, chooses. */
export function stoneAt(terrain: Terrain, at: readonly [number, number, number], roll: number): number
{
    soilFieldsAt(terrain, ...at, 0, fields);
    const [first = 0, second = 0, patch = 0] = fields;
    const { width, fray } = stoneBorder;
    const beyond = (field: number, border: number): boolean => smoothstep(border - width, border + width, field + fray * patch) > roll;
    if (beyond(second, stoneBorder.second)) {return 3;}
    if (beyond(-first, stoneBorder.first)) {return 2;}
    return beyond(first, stoneBorder.first) ? 1 : 0;
}

/**
 * Where the surface types lie on the home planet, as the edges of smoothsteps; the shader and the
 * plants go by them. Scree lies on slopes (in metres per metre) too steep for soil and not yet
 * cliffs, the more the colder and drier it is and not under trees; earth cracks on level ground that is dry.
 */
export const soilRules = {
    scree: { from: [0.36, 0.5], to: [1, 0.75], cold: [0.45, 0.25], dry: [0.45, 0.3], byCold: 0.35, byDry: 0.3, byWoods: 0.45, patch: [0, 0.2] },
    cracked: { dry: [0.36, 0.26], level: [0.1, 0.03], patch: [0.02, -0.12] },
} as const;

/** How little grows at a place on the home planet because of what the ground is, 0 to 1: nothing on scree, next to nothing on cracked earth. */
export function barrenAt(terrain: Terrain, at: readonly [number, number, number], steepness: number, temperature: number, moisture: number, woods: number): number
{
    const { scree, cracked } = soilRules;
    const [slope, basin] = [smoothstep(...scree.from, steepness) * smoothstep(...scree.to, steepness), smoothstep(...cracked.dry, moisture) * smoothstep(...cracked.level, steepness)];
    if (slope <= 0 && basin <= 0) {return 0;}
    const patch = patchAt(terrain, ...at, 0);
    const loose = patch + scree.byCold * smoothstep(...scree.cold, temperature) + scree.byDry * smoothstep(...scree.dry, moisture) - scree.byWoods * woods;
    return Math.max(slope * smoothstep(...scree.patch, loose), 0.9 * basin * smoothstep(...cracked.patch, patch));
}
