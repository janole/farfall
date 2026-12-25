import type { Material, Mesh } from "three/webgpu";

import { compileMesh } from "./renderer.ts";

// Shaders made ready before they are drawn. A material drawn for the first time holds the frame up
// until the GPU's driver has compiled it, which takes a tenth of a second or more for the ground or
// a tree and seconds for all of them. Whatever comes into view in flight asks here first and stays
// hidden until its material has been compiled in the background. A material is compiled once, with
// the first mesh that asks; the others that use it must have the same attributes and take shadows
// as that one does. Shadow casters can't be compiled this way, as the shadow maps draw them with
// materials of three.js's own.

/** How soon a material is needed: the first picture waits for it, something in view does, it will be before long, or perhaps never. */
export type Need = "first" | "now" | "soon" | "later";
const needs: readonly Need[] = ["first", "now", "soon", "later"];

const compiled = new WeakSet<Material>();
/** What is still to be compiled, by material. */
const queue = new Map<Material, { mesh: Mesh; need: Need }>();
let compiling: Material | null = null;
let working = false;
/** Whether the first picture is still to come, which nothing else may hold up. */
let starting = true;

function takeNext(): [Material, Mesh] | null
{
    for (const need of starting ? needs.slice(0, 1) : needs)
    {
        for (const [material, wanted] of queue)
        {
            if (wanted.need !== need) {continue;}
            queue.delete(material);
            return [material, wanted.mesh];
        }
    }
    return null;
}

// One at a time: the driver gets through them no faster together, and holds frames up while it has several.
async function work(): Promise<void>
{
    // After the frame that asked, not in the middle of it.
    await Promise.resolve();
    for (let next = takeNext(); next; next = takeNext())
    {
        const [material, mesh] = next;
        compiling = material;
        try {await compileMesh(mesh, material);}
        // It is drawn all the same, which tries again.
        catch (error) {console.error(error);}
        compiled.add(material);
    }
    compiling = null;
    working = false;
}

function start(): void
{
    if (working) {return;}
    working = true;
    void work();
}

/** Lets what the first picture doesn't need be compiled as well; call once it is drawn. */
export function startWarmUp(): void
{
    starting = false;
    start();
}

/** Whether a mesh can be drawn with a material without holding up the frame; has it compiled if not, before what is needed less soon. Asking again changes how soon. */
export function ready(mesh: Mesh, material = mesh.material as Material, need: Need = "soon"): boolean
{
    if (compiled.has(material)) {return true;}
    if (material === compiling) {return false;}
    const wanted = queue.get(material);
    if (wanted) {wanted.need = need;}
    else {queue.set(material, { mesh, need });}
    start();
    return false;
}
