import { atomicAdd, atomicStore, atomicSub, dot, float, Fn, If, instanceIndex, Loop, Return, storage, uint, uniform, uniformArray, vec4 } from "three/tsl";
import type { BufferGeometry, Node } from "three/webgpu";
import { IndirectStorageBufferAttribute, StorageBufferAttribute, Vector4 } from "three/webgpu";

import { readBuffer, runCompute } from "../renderer.ts";
import type { ObjectNodes, Picker } from "./picker.ts";
import type { DrawList, PickView, Way } from "./rings.ts";
import { farthest, firstList, firstShapes, layerRings, lists, overlap, pageCount, storeRoom } from "./rings.ts";
import { looksSteps, objectFloats, tileCapacity } from "./tiles.ts";

// Picks what to draw with a compute shader, on WebGPU: every loaded object is looked at once a
// frame, and those in view add their index to the lists they belong to and to those lists' draw
// arguments, so the CPU never touches an object after it is loaded. The vertex shader looks the
// object up by the index. three.js's WebGL 2 fallback runs compute shaders as transform feedback,
// which has neither atomics nor indirect draws, so there src/scatter/pick-cpu.ts does the same.

/** Numbers in an indexed indirect draw's arguments; the second is the instance count. */
const drawArgs = 5;
/** The planes of the view that are tested: its four sides, which meet in the camera, so what is behind it fails them too. */
const planeCount = 4;

/** A number of each layer's, for the layer a shape belongs to. */
function byLayer(shape: Node<"uint">, values: readonly number[]): Node<"float">
{
    return values.slice(1).reduce<Node<"float">>((chosen, value, n) => shape.greaterThanEqual(firstShapes[n + 1] ?? 0).select(float(value), chosen), float(values[0] ?? 0));
}

/** Makes the picker for WebGPU. */
export function makeGpuPicker(): Picker
{
    const store = new StorageBufferAttribute(new Float32Array(storeRoom * objectFloats), 4);
    const pages = new StorageBufferAttribute(new Float32Array(pageCount * 4), 4);
    const picked = new StorageBufferAttribute(new Uint32Array(lists.reduce((sum, { room }) => sum + room, 0)), 1);
    const args = new IndirectStorageBufferAttribute(new Uint32Array(lists.length * drawArgs), 1);
    const planes = Array.from({ length: planeCount }, () => new Vector4());
    const planeNodes = uniformArray(planes, "vec4");
    const casting = uniform(0);

    const storeNode = storage(store, "vec4", storeRoom * 2).toReadOnly();
    const pageNode = storage(pages, "vec4", pageCount).toReadOnly();
    const pickedNode = storage(picked, "uint", picked.count);
    const argsNode = storage(args, "uint", args.count).toAtomic();

    const empty = Fn(() => { atomicStore(argsNode.element(instanceIndex.mul(drawArgs).add(1)), uint(0)); })().computeKernel([1]);

    const fill = Fn(() =>
    {
        const page = pageNode.element(instanceIndex.div(tileCapacity)).toVar();
        const object = storeNode.element(instanceIndex.mul(2)).toVar();
        If(page.w.lessThanEqual(0).or(object.w.lessThanEqual(0)), () => { Return(); });
        const centre = page.xyz.add(object.xyz).toVar();
        const away = centre.length().toVar();
        const radii = away.div(object.w).toVar();
        const shape = storeNode.element(instanceIndex.mul(2).add(1)).w.div(looksSteps * looksSteps).floor().toUint().toVar();
        If(radii.greaterThan(byLayer(shape, layerRings.map(({ card }) => card))).or(away.greaterThan(farthest)), () => { Return(); });
        const nearEnd = byLayer(shape, layerRings.map(({ near }) => near)).toVar();
        const midEnd = byLayer(shape, layerRings.map(({ mid }) => mid)).toVar();
        const add = (way: Way): void =>
        {
            const first = firstList(way);
            const { start, room } = lists[first] as DrawList;
            const which = way === "card" ? byLayer(shape, layerRings.map((_, layer) => layer)).toUint() : shape;
            const count = argsNode.element(which.add(first).mul(drawArgs).add(1));
            const slot = atomicAdd(count, uint(1)).toVar() as unknown as Node<"uint">;
            If(slot.lessThan(room), () => { pickedNode.element(which.mul(room).add(start).add(slot)).assign(instanceIndex.add(0)); })
                .Else(() => { atomicSub(count, uint(1)); });
        };
        If(casting.greaterThan(0).and(away.lessThan(byLayer(shape, layerRings.map(({ casts }) => casts.within)))).and(radii.lessThan(byLayer(shape, layerRings.map(({ casts }) => casts.radii)))), () => { add("cast"); });
        Loop(planeCount, ({ i }) =>
        {
            const plane = planeNodes.element(i) as unknown as Node<"vec4">;
            If(dot(plane.xyz, centre).add(plane.w).lessThan(object.w.negate()), () => { Return(); });
        });
        If(radii.lessThan(nearEnd.mul(1 + overlap)), () => { add("near"); });
        If(radii.greaterThan(nearEnd.mul(1 - overlap)).and(radii.lessThan(midEnd.mul(1 + overlap))), () => { add("mid"); });
        If(radii.greaterThan(midEnd.mul(1 - overlap)), () => { add("card"); });
    })().computeKernel([64]);

    return {
        load: (page, objects) =>
        {
            const start = page * tileCapacity * objectFloats;
            const array = store.array as Float32Array;
            array.fill(0, start, start + tileCapacity * objectFloats);
            array.set(objects, start);
            store.addUpdateRange(start, tileCapacity * objectFloats);
            store.needsUpdate = true;
        },
        pick: (view: PickView) =>
        {
            if (view.used > 0) {pages.addUpdateRange(0, view.used * 4);}
            (pages.array as Float32Array).set(view.pages.subarray(0, view.used * 4));
            pages.needsUpdate = view.used > 0;
            view.frustum.planes.slice(0, planeCount).forEach(({ normal, constant }, n) => planes[n]?.set(normal.x, normal.y, normal.z, constant));
            casting.value = view.shadows ? 1 : 0;
            runCompute(empty, lists.length);
            if (view.used > 0) {runCompute(fill, view.used * tileCapacity);}
        },
        // Only the GPU knows.
        mayDraw: () => true,
        instanced: (geometry: BufferGeometry, list: number) =>
        {
            args.array.set([geometry.index?.count ?? 0, 0, 0, 0, 0], list * drawArgs);
            geometry.setIndirect(args, list * drawArgs * Uint32Array.BYTES_PER_ELEMENT);
            return geometry;
        },
        objects: ({ start }): ObjectNodes =>
        {
            const readPicked = storage(picked, "uint", picked.count).toReadOnly();
            const index = readPicked.element(instanceIndex.add(start)).toVar();
            const page = pageNode.element(index.div(tileCapacity)).toVar();
            const object = storeNode.element(index.mul(2)).toVar();
            return { place: vec4(page.xyz.add(object.xyz), object.w), stance: storeNode.element(index.mul(2).add(1)), growth: float(page.w) };
        },
        counts: async () =>
        {
            const held = new Uint32Array(await readBuffer(args));
            return lists.map((_, n) => held[n * drawArgs + 1] ?? 0);
        },
    };
}
