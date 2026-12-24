import type { Frustum } from "three/webgpu";

import { patchSize } from "../terrain.ts";
import type { Casts, Rings, ScatterLayer } from "./layers.ts";
import { layers, tileCapacity, tilesNear } from "./tiles.ts";

// How a scattered object is drawn, by its distance as a multiple of its radius, so by how large it
// looks: its full mesh, a simpler one, an impostor card, and past the last ring nothing, as the
// ground's colour carries on. Each layer says where its rings end. Two neighbouring rings overlap
// and dissolve into each other per pixel; at the far end an object shrinks away once it is a few
// pixels wide. Every ring and shape has a list of the objects to draw that way, filled afresh each
// frame: by a compute shader on WebGPU (src/scatter/pick-gpu.ts), by the CPU on WebGL 2
// (src/scatter/pick-cpu.ts).

/** Two rings overlap by this share of the distance to either side of the first one's end. */
export const overlap = 0.12;
/** An object starts shrinking at this share of the last ring's end. */
export const shrinkFrom = 0.75;
/** Objects further than this in metres are left out whatever their size. */
export const farthest = 10_000;

/** The ways an object is drawn. */
export const ways = ["near", "mid", "card", "cast"] as const;
export type Way = typeof ways[number];

/** One list: how its objects are drawn, their layer and their shape in it (null for a list of all its shapes), and where its room in the shared index buffer starts and how much it has. */
export interface DrawList {
    way: Way;
    layer: number;
    shape: number | null;
    start: number;
    room: number;
}

/** The most objects drawn per shape as meshes, and per layer as cards. */
const room: Record<Way, number> = { near: 2048, mid: 16_384, card: 131_072, cast: 8192 };

/** Where each layer's shapes start among all layers' shapes; an object's packed looks hold its shape's place there. */
export const firstShapes: readonly number[] = layers.map((_, l) => layers.slice(0, l).reduce((sum, { shapes }) => sum + shapes, 0));

/** The layer each shape belongs to. */
export const shapeLayers: readonly number[] = layers.flatMap(({ shapes }, l) => Array.from({ length: shapes }, () => l));

/** Every layer's rings and what of it casts shadows. */
export const layerRings: readonly (Rings & { casts: Casts })[] = layers.map(({ rings, casts }) => ({ ...rings, casts }));

/** Objects within this distance of the camera may cast shadows, whatever their layer. */
export const castsWithin = Math.max(...layers.map(({ casts }) => casts.within));

/** Every list; those of one way are in a row, by shape, or by layer for the cards. */
export const lists: readonly DrawList[] = (() =>
{
    let start = 0;
    return ways.flatMap(way => layers.flatMap(({ shapes }, layer) => (way === "card" ? [null] : Array.from({ length: shapes }, (_, shape) => shape)).map(shape =>
    {
        const list = { way, layer, shape, start, room: room[way] };
        start += list.room;
        return list;
    })));
})();

/** The place in `lists` of a way's first list. */
export function firstList(way: Way): number
{
    return lists.findIndex(list => list.way === way);
}

/** How far away a size class's largest objects are still drawn, in metres. */
export function seenFrom({ classes, rings }: ScatterLayer, size: number): number
{
    return Math.min(farthest, (classes[size]?.radius[1] ?? 0) * rings.card);
}

// The most tiles wanted at once: on the ground at a corner of the cube, where a level's squares are
// smallest, were every size class's tiles just as wide as they have to be.
function mostTiles(): number
{
    const level = 12;
    const corner = [1, 1, 1].map(c => c / Math.sqrt(3)) as [number, number, number];
    return layers.reduce((sum, layer, l) => sum + layer.classes.reduce((tiles, { tile }, size) =>
    {
        // A hair over, so that rounding doesn't make it the next broader level.
        const radius = 1.000_001 * tile * 2 ** level / patchSize(1, 0);
        return tiles + tilesNear(radius, 0, l, size, corner, seenFrom(layer, size)).length;
    }, 0), 0);
}

/** Pages of tileCapacity objects in the store, one per loaded tile. */
export const pageCount = mostTiles();
/** Objects the store has room for. */
export const storeRoom = pageCount * tileCapacity;

/** What picking goes by in a frame. */
export interface PickView {
    /** Four numbers a page: its tile's origin in the scene, and how far its objects have grown in, 0 (or nothing loaded) to 1. */
    pages: Float32Array;
    /** Pages from here on are empty. */
    used: number;
    frustum: Frustum;
    /** The radius round its origin that a page's objects lie in. */
    reach: Float32Array;
    /** Whether to list what casts shadows. */
    shadows: boolean;
}
