import { attribute } from "three/tsl";
import type { BufferGeometry } from "three/webgpu";
import { DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Sphere } from "three/webgpu";

import type { ObjectNodes, Picker } from "./picker.ts";
import type { PickView } from "./rings.ts";
import { castsWithin, farthest, firstList, layerRings, lists, overlap, shapeLayers, storeRoom } from "./rings.ts";
import { looksSteps, objectFloats, tileCapacity } from "./tiles.ts";

// Picks what to draw on the CPU, for WebGL 2: the same tests as src/scatter/pick-gpu.ts, with whole
// tiles left out first, and each list's objects written into instanced attributes.

/** Where the rings of each shape start and end, overlaps included, in radii. */
const shapeRings = shapeLayers.map(layer =>
{
    const { near = 0, mid = 0, card = 0, casts = { within: 0, radii: 0 } } = layerRings[layer] ?? {};
    return { layer, nearTo: near * (1 + overlap), midFrom: near * (1 - overlap), midTo: mid * (1 + overlap), cardFrom: mid * (1 - overlap), end: card, casts };
});

/** A list's instanced attributes and the geometry that draws them. */
interface Filled {
    place: InstancedBufferAttribute;
    stance: InstancedBufferAttribute;
    growth: InstancedBufferAttribute;
    geometry: InstancedBufferGeometry | null;
    count: number;
}

/** Makes the picker for WebGL 2. */
export function makeCpuPicker(): Picker
{
    const store = new Float32Array(storeRoom * objectFloats);
    const counts = new Int32Array(storeRoom / tileCapacity);
    const make = (room: number, size: number): InstancedBufferAttribute => new InstancedBufferAttribute(new Float32Array(room * size), size).setUsage(DynamicDrawUsage);
    const filled: Filled[] = lists.map(({ room }) => ({ place: make(room, 4), stance: make(room, 4), growth: make(room, 1), geometry: null, count: 0 }));
    const starts = { near: firstList("near"), mid: firstList("mid"), card: firstList("card"), cast: firstList("cast") };
    const sphere = new Sphere();

    const put = (list: number, x: number, y: number, z: number, offset: number, growth: number): void =>
    {
        const into = filled[list];
        const room = lists[list]?.room ?? 0;
        if (!into || into.count >= room) {return;}
        const at = into.count++;
        const [place, stance] = [into.place.array, into.stance.array];
        place[at * 4] = x;
        place[at * 4 + 1] = y;
        place[at * 4 + 2] = z;
        place[at * 4 + 3] = store[offset + 3] ?? 0;
        for (let k = 0; k < 4; k++) {stance[at * 4 + k] = store[offset + 4 + k] ?? 0;}
        into.growth.array[at] = growth;
    };

    // The view's planes one after the other, four numbers each.
    const sides = new Float64Array(24);

    // One page's objects; `inside` when all of it is in view, `nearest` as near as any of them can be.
    const pickPage = (page: number, view: PickView, seen: boolean, inside: boolean, casting: boolean, nearest: number): void =>
    {
        const [px, py, pz, growth] = view.pages.subarray(page * 4, page * 4 + 4) as unknown as [number, number, number, number];
        const first = page * tileCapacity * objectFloats;
        const end = first + (counts[page] ?? 0) * objectFloats;
        // A tile's objects are all of one layer, biggest first: once they are too small for even the nearest place, so is the rest.
        const reach = shapeRings[Math.floor((store[first + 7] ?? 0) / (looksSteps * looksSteps))]?.end ?? 0;
        const least = nearest / reach;
        for (let offset = first; offset < end; offset += objectFloats)
        {
            const radius = store[offset + 3] ?? 1;
            if (radius < least) {return;}
            const x = px + (store[offset] ?? 0), y = py + (store[offset + 1] ?? 0), z = pz + (store[offset + 2] ?? 0);
            const away = Math.sqrt(x * x + y * y + z * z);
            const radii = away / radius;
            const shape = Math.floor((store[offset + 7] ?? 0) / (looksSteps * looksSteps));
            const rings = shapeRings[shape];
            if (!rings || radii > rings.end || away > farthest) {continue;}
            const { layer, nearTo, midFrom, midTo, cardFrom, casts } = rings;
            if (casting && away < casts.within && radii < casts.radii) {put(starts.cast + shape, x, y, z, offset, growth);}
            if (!seen || !inside && isOutside(x, y, z, radius)) {continue;}
            if (radii < nearTo) {put(starts.near + shape, x, y, z, offset, growth);}
            if (radii > midFrom && radii < midTo) {put(starts.mid + shape, x, y, z, offset, growth);}
            if (radii > cardFrom) {put(starts.card + layer, x, y, z, offset, growth);}
        }
    };

    const isOutside = (x: number, y: number, z: number, radius: number): boolean =>
    {
        for (let side = 0; side < sides.length; side += 4)
        {
            if ((sides[side] ?? 0) * x + (sides[side + 1] ?? 0) * y + (sides[side + 2] ?? 0) * z + (sides[side + 3] ?? 0) < -radius) {return true;}
        }
        return false;
    };

    return {
        load: (page, objects) =>
        {
            store.set(objects, page * tileCapacity * objectFloats);
            counts[page] = objects.length / objectFloats;
        },
        pick: view =>
        {
            for (const list of filled) {list.count = 0;}
            view.frustum.planes.forEach(({ normal, constant }, n) => { sides.set([normal.x, normal.y, normal.z, constant], n * 4); });
            for (let page = 0; page < view.used; page++)
            {
                if ((view.pages[page * 4 + 3] ?? 0) <= 0) {continue;}
                const reach = view.reach[page] ?? 0;
                sphere.center.fromArray(view.pages, page * 4);
                sphere.radius = reach;
                const away = sphere.center.length() - reach;
                const seen = away < farthest && view.frustum.intersectsSphere(sphere);
                const casting = view.shadows && away < castsWithin;
                if (!seen && !casting) {continue;}
                const inside = seen && view.frustum.planes.every(plane => plane.distanceToPoint(sphere.center) > reach);
                pickPage(page, view, seen, inside, casting, away);
            }
            for (const { place, stance, growth, geometry, count } of filled)
            {
                if (geometry) {geometry.instanceCount = count;}
                if (count === 0) {continue;}
                for (const buffer of [place, stance, growth])
                {
                    buffer.addUpdateRange(0, count * buffer.itemSize);
                    buffer.needsUpdate = true;
                }
            }
        },
        mayDraw: list => (filled[list]?.count ?? 0) > 0,
        instanced: (geometry: BufferGeometry, list: number) =>
        {
            const into = filled[list];
            const drawn = new InstancedBufferGeometry();
            if (!into) {return drawn;}
            drawn.setIndex(geometry.index);
            for (const [name, buffer] of Object.entries(geometry.attributes)) {drawn.setAttribute(name, buffer);}
            drawn.setAttribute("place", into.place);
            drawn.setAttribute("stance", into.stance);
            drawn.setAttribute("growth", into.growth);
            drawn.instanceCount = 0;
            into.geometry = drawn;
            return drawn;
        },
        objects: (): ObjectNodes => ({ place: attribute<"vec4">("place", "vec4"), stance: attribute<"vec4">("stance", "vec4"), growth: attribute<"float">("growth", "float") }),
        counts: () => Promise.resolve(filled.map(({ count }) => count)),
    };
}
