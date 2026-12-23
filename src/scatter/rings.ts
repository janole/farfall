import type { Frustum } from "three/webgpu";

import { layers, tileCapacity } from "./tiles.ts";

// How a scattered object is drawn, by its distance as a multiple of its radius, so by how large it
// looks: its full mesh, a simpler one, an impostor card, and past the last ring nothing, as the
// ground's colour carries on. Two neighbouring rings overlap and dissolve into each other per
// pixel; at the far end an object shrinks away once it is a few pixels wide. Every ring and shape
// has a list of the objects to draw that way, filled afresh each frame: by a compute shader on
// WebGPU (src/scatter/pick-gpu.ts), by the CPU on WebGL 2 (src/scatter/pick-cpu.ts).

/** Where each ring ends, in radii from the camera. */
export const ringEnds = { near: 42, mid: 200, card: 700 } as const;
/** Two rings overlap by this share of the distance to either side of the first one's end. */
export const overlap = 0.12;
/** An object starts shrinking at this share of the last ring's end. */
export const shrinkFrom = 0.75;
/** Objects further than this in metres are left out whatever their size. */
export const farthest = 10_000;
/** What casts shadows: objects within this many metres and radii of the camera, in view or not. */
export const casts = { within: 900, radii: 260 } as const;

/** The ways an object is drawn. */
export const ways = ["near", "mid", "card", "cast"] as const;
export type Way = typeof ways[number];

/** One list: how its objects are drawn, their shape (null for a list of all shapes), and where its room in the shared index buffer starts and how much it has. */
export interface DrawList {
    way: Way;
    shape: number | null;
    start: number;
    room: number;
}

/** The most objects drawn per shape as meshes, and in all as cards. */
const room: Record<Way, number> = { near: 2048, mid: 16_384, card: 131_072, cast: 8192 };

/** Every shape of every layer, one after the other; an object's packed looks hold its place here. */
export const shapeCount = layers.reduce((sum, { shapes }) => sum + shapes, 0);

/** Every list; those of one way are in a row, by shape. */
export const lists: readonly DrawList[] = (() =>
{
    let start = 0;
    return ways.flatMap(way => (way === "card" ? [null] : Array.from({ length: shapeCount }, (_, shape) => shape)).map(shape =>
    {
        const list = { way, shape, start, room: room[way] };
        start += list.room;
        return list;
    }));
})();

/** The place in `lists` of a way's first list. */
export function firstList(way: Way): number
{
    return lists.findIndex(list => list.way === way);
}

/** Pages of tileCapacity objects in the store, one per loaded tile. */
export const pageCount = 512;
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
