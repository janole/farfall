import { BufferAttribute, BufferGeometry, IcosahedronGeometry, Vector3 } from "three/webgpu";

import { random } from "../terrain.ts";
import { rocks } from "./rocks.ts";

// The rocks' shapes: a rounded lump cut by random planes, as stone breaks along flat faces, with a
// little unevenness on top. The full and the simple mesh of a shape sample the same surface, so one
// can dissolve into the other. All fit into a unit sphere, wider than tall.

/** A shape's meshes by ring; the card is baked from the full one. */
export interface ShapeMeshes {
    near: BufferGeometry;
    mid: BufferGeometry;
}

/** Subdivisions of the icosahedron's edges: 20 (d + 1)² triangles. */
const subdivisions = { near: 7, mid: 2 } as const;

interface Cut {
    normal: Vector3;
    reach: number;
}

// How far the surface is from the centre in a direction, the lump and the unevenness included.
function surfaceReach(at: Vector3, cuts: readonly Cut[], waves: readonly Vector3[]): number
{
    let reach = 1;
    for (const { normal, reach: cut } of cuts)
    {
        const facing = at.dot(normal);
        if (facing > 0) {reach = Math.min(reach, cut / facing);}
    }
    return reach * (1 + waves.reduce((sum, wave) => sum + 0.022 * Math.sin(at.dot(wave)), 0));
}

function makeMesh(detail: number, cuts: readonly Cut[], waves: readonly Vector3[], widths: Vector3): BufferGeometry
{
    const sphere = new IcosahedronGeometry(1, detail).getAttribute("position");
    // three.js gives every triangle corners of its own; shared ones make the light run over edges.
    const points: number[] = [];
    const indices: number[] = [];
    const known = new Map<string, number>();
    const at = new Vector3();
    for (let n = 0; n < sphere.count; n++)
    {
        at.fromBufferAttribute(sphere, n).normalize();
        const key = at.toArray().map(c => Math.round(c * 1e4)).join("/");
        let index = known.get(key);
        if (index === undefined)
        {
            index = points.length / 3;
            known.set(key, index);
            at.multiplyScalar(surfaceReach(at, cuts, waves)).multiply(widths);
            points.push(...at.toArray());
        }
        indices.push(index);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
    geometry.setIndex(new BufferAttribute(new Uint16Array(indices), 1));
    geometry.computeVertexNormals();
    return geometry;
}

/** The meshes of every rock shape, the same on every machine. */
export function rockShapes(): ShapeMeshes[]
{
    const next = random(rocks.seed);
    const somewhere = (): Vector3 => new Vector3(2 * next() - 1, 2 * next() - 1, 2 * next() - 1).normalize();
    return Array.from({ length: rocks.shapes }, () =>
    {
        const cuts = Array.from({ length: 10 }, () => ({ normal: somewhere(), reach: 0.48 + 0.36 * next() }));
        const waves = Array.from({ length: 5 }, () => somewhere().multiplyScalar(4 + 7 * next()));
        const widths = new Vector3(1, 0.62 + 0.3 * next(), 0.72 + 0.25 * next());
        return { near: makeMesh(subdivisions.near, cuts, waves, widths), mid: makeMesh(subdivisions.mid, cuts, waves, widths) };
    });
}
