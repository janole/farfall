import type { Object3D } from "three/webgpu";

// World positions: plain JS numbers (64-bit) in metres, in a frame centred on the planet. They
// never reach the GPU as they are; src/origin.ts turns them into scene positions relative to the
// camera. Three.js vectors are 32-bit on the GPU, so they hold only directions and scene positions.

/** A position in the planet-centred world frame, in metres, at full 64-bit precision. */
export interface WorldVec {
    x: number;
    y: number;
    z: number;
}

/** A scene object that lives at a world position; its scene position is derived every frame. */
export interface Body {
    object: Object3D;
    position: WorldVec;
}

/** Every body in the world, in the order they were added. */
export const bodies: Body[] = [];

/** A world position. */
export function worldVec(x: number, y: number, z: number): WorldVec
{
    return { x, y, z };
}

/** The sum of a and b scaled by s. */
export function addScaled(a: WorldVec, b: WorldVec, s = 1): WorldVec
{
    return { x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s };
}

/** Adds an object to the world at a position and returns its body, whose position may be moved. */
export function addBody(object: Object3D, position: WorldVec): Body
{
    const body = { object, position: { ...position } };
    bodies.push(body);
    return body;
}

/** Takes a body out of the world. */
export function removeBody(body: Body): void
{
    const index = bodies.indexOf(body);
    if (index >= 0) {bodies.splice(index, 1);}
}
