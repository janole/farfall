import type { BufferGeometry, Node } from "three/webgpu";

import type { DrawList, PickView } from "./rings.ts";

/** An object as a vertex shader reads it. */
export interface ObjectNodes {
    /** Its centre in the scene, then its radius in metres. */
    place: Node<"vec4">;
    /** The x, y and z of the quaternion it stands by, then its packed looks. */
    stance: Node<"vec4">;
    /** How far it has grown in since it was loaded, 0 to 1. */
    growth: Node<"float">;
}

/** Keeps the loaded objects and fills the lists in src/scatter/rings.ts: the seam between the two backends' ways of doing it. */
export interface Picker {
    /** Puts a tile's objects in a page, over whatever was there. */
    load: (page: number, objects: Float32Array) => void;
    /** Fills every list for the frame to come. */
    pick: (view: PickView) => void;
    /** Whether a list may hold anything this frame; only the CPU's picker can rule it out. */
    mayDraw: (list: number) => boolean;
    /** A geometry that draws a list's objects, once each. */
    instanced: (geometry: BufferGeometry, list: number) => BufferGeometry;
    /** What a list's vertex shader reads its object from. */
    objects: (list: DrawList) => ObjectNodes;
    /** How many objects each list held in the last frame. */
    counts: () => Promise<number[]>;
}
