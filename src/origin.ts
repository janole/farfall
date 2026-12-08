import { Vector3 } from "three/webgpu";

import type { WorldVec } from "./world.ts";
import { bodies } from "./world.ts";

// The camera sits at the scene's origin and only rotates. Each frame every body's scene position
// becomes its world position minus the camera's, subtracted here in 64 bits before three.js sees
// it, so whatever is near the camera stays exact in 32-bit floats however far it is from the
// planet's centre. Nothing else maps world positions to scene positions.

/** The camera's position in the world frame. */
export const eye: WorldVec = { x: 0, y: 0, z: 0 };

/** Moves the camera to a world position. */
export function setEye(position: WorldVec): void
{
    Object.assign(eye, position);
}

/** A world position as a scene position, relative to the camera. */
export function toScene(position: WorldVec, target = new Vector3()): Vector3
{
    return target.set(position.x - eye.x, position.y - eye.y, position.z - eye.z);
}

/** Places every body in the scene relative to the camera; call once per frame before drawing. */
export function placeBodies(): void
{
    for (const { object, position } of bodies)
    {
        toScene(position, object.position);
    }
}
