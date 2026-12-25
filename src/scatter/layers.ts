import type { Biome } from "../surface.ts";
import type { Terrain } from "../terrain.ts";

// The seam between the scatter system and what it places: a layer is one family of objects, such as
// rocks, with the sizes it comes in and its rule for where they stand. The worker asks the layer about
// every spot of a jittered lattice; src/scatter/tiles.ts owns the lattice and the packing. No
// three.js, so it runs in the worker and in Node.

/** The natural, dry ground at a spot a layer may use. */
export interface Spot {
    /** The unit direction from the planet's centre. */
    at: readonly [number, number, number];
    /** The ground's height above the planet's radius, in metres. */
    height: number;
    /** How steep the ground is there, as the tangent of its angle. */
    steepness: number;
    /** The climate on the home planet, null elsewhere. */
    biome: Biome | null;
    /** How far people have cleared the ground for a settlement and its fields, 0 to 1. */
    cleared: number;
}

/** Objects of one range of sizes, scattered over square tiles that are loaded together. */
export interface SizeClass {
    /** The least and greatest radius, in metres; small ones are far more common. */
    radius: readonly [number, number];
    /** The least a tile is wide, in metres; the next broader quadtree level is used. */
    tile: number;
    /** The share of the spots it may fill, on top of the layer's own density. */
    share: number;
}

/** Where each way of drawing an object ends, in its radii from the camera; past the last it isn't drawn. */
export interface Rings {
    near: number;
    mid: number;
    card: number;
}

/** Objects within this many metres and radii of the camera cast shadows, in view or not. */
export interface Casts {
    within: number;
    radii: number;
}

/** What is rolled for a spot's object: its radius in metres, and two numbers from 0 to 1 for its shape and its shade. */
export interface Chance {
    radius: number;
    roll: number;
    tint: number;
}

/** What a layer puts at a spot. */
export interface Placement {
    /** Which of the layer's shapes. */
    shape: number;
    /** Its size as a share of the one rolled for it; no larger than its class allows. */
    size: number;
    /** How much of the object is below the ground, as a share of its radius. */
    sunk: number;
    /** How far it leans with the slope, 0 upright to 1 square to the ground. */
    lean: number;
    /** How much snow or frost lies on it, 0 to 1. */
    frost: number;
    /** Its shade among its kind, 0 to 1. */
    tint: number;
}

/** A family of scattered objects. */
export interface ScatterLayer {
    /** Goes into the hashes, so two layers never share their places. */
    seed: number;
    classes: readonly SizeClass[];
    /** How many shapes its objects come in. */
    shapes: number;
    /** How far an object's middle is above its foot, in its radii. */
    rest: number;
    rings: Rings;
    casts: Casts;
    /** Whether any of it is found on a body at all; where not, its tiles are never asked for. */
    foundOn: (terrain: Terrain) => boolean;
    /** The most density may give at a unit direction, 0 to 1, from as little as possible: spots that fail it cost nothing more. */
    cover: (terrain: Terrain, at: Spot["at"]) => number;
    /** The chance that a spot holds an object, 0 to 1, no more than `cover`. */
    density: (terrain: Terrain, spot: Spot) => number;
    /** What stands at a spot that passed. */
    place: (terrain: Terrain, spot: Spot, chance: Chance) => Placement;
}
