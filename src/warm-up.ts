import type { Material, Mesh } from "three/webgpu";

import { compileMesh } from "./renderer.ts";

// Shaders made ready before they are drawn. A material drawn for the first time holds the frame up
// until the GPU's driver has compiled it, which takes a tenth of a second or more for the ground or
// a tree and seconds for all of them. Whatever comes into view in flight asks here first and stays
// hidden until its material has been compiled in the background. A material is compiled once, with
// the first mesh that asks; the others that use it must have the same attributes and take shadows
// as that one does. Shadow casters can't be compiled this way, as the shadow maps draw them with
// materials of three.js's own.

const compiled = new WeakSet<Material>();
const asked = new WeakSet<Material>();
const queue: { mesh: Mesh; material: Material }[] = [];
let busy = false;

// One at a time: the driver gets through them no faster together, and holds frames up while it has several.
async function work(): Promise<void>
{
    busy = true;
    // After the frame that asked, not in the middle of it.
    await Promise.resolve();
    for (let next = queue.shift(); next; next = queue.shift())
    {
        try {await compileMesh(next.mesh, next.material);}
        // It is drawn all the same, which tries again.
        catch (error) {console.error(error);}
        compiled.add(next.material);
    }
    busy = false;
}

/** Whether a mesh can be drawn with a material without holding up the frame; has it compiled if not. */
export function ready(mesh: Mesh, material = mesh.material as Material): boolean
{
    if (compiled.has(material)) {return true;}
    if (!asked.has(material))
    {
        asked.add(material);
        queue.push({ mesh, material });
        if (!busy) {void work();}
    }
    return false;
}
