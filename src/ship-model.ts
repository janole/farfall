import type { Object3D } from "three/webgpu";
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshStandardMaterial, Vector3 } from "three/webgpu";

import { color } from "./palette.ts";

// The placeholder ship: a flat-shaded dart about 10 m wide and 9 m long, nose along -z, with a
// fin on top so its up side reads from the chase camera.

type Point = readonly [number, number, number];

const nose: Point = [0, 0, -6];
const left: Point = [-5, -0.3, 3];
const right: Point = [5, -0.3, 3];
const top: Point = [0, 1.4, 1.5];
const bottom: Point = [0, -0.9, 1.5];
const hull: Point[][] = [[nose, top, left], [nose, right, top], [nose, left, bottom], [nose, bottom, right], [left, top, bottom], [right, bottom, top]];
const fin: Point[][] = [[[0, 1.2, 0.5], [0, 2.8, 3.4], [0, 1, 3]]];

// Triangles from a list of corners, each wound to face away from the given centre.
function triangles(faces: Point[][], centre: Vector3): BufferGeometry
{
    const positions: number[] = [];
    const [a, b, c, n, mid] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
    for (const face of faces)
    {
        const [p, q, r] = face.map(point => new Vector3(...point)) as [Vector3, Vector3, Vector3];
        n.crossVectors(b.subVectors(q, p), c.subVectors(r, p));
        mid.copy(p).add(q).add(r).divideScalar(3).sub(centre);
        const corners = n.dot(mid) < 0 ? [p, r, q] : [p, q, r];
        for (const corner of corners) {positions.push(...a.copy(corner).toArray());}
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
    geometry.computeVertexNormals();
    return geometry;
}

/** A new placeholder ship model, centred on its own origin. */
export function makeShipModel(): Object3D
{
    const material = new MeshStandardMaterial({ color: color("ship"), flatShading: true, roughness: 0.6, metalness: 0.2 });
    const finMaterial = new MeshStandardMaterial({ color: color("shipTrim"), flatShading: true, side: DoubleSide });
    const model = new Group();
    model.add(new Mesh(triangles(hull, new Vector3(0, 0, 1)), material), new Mesh(triangles(fin, new Vector3()), finMaterial));
    return model;
}
