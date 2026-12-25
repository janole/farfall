import { dot, renderGroup, uniform, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Vector2, Vector3 } from "three/webgpu";

import { clock } from "./clock.ts";
import { eye } from "./origin.ts";
import type { Planet } from "./system.ts";
import { relative } from "./system.ts";
import type { WorldVec } from "./world.ts";

// A flat place to stand near the camera: a plane that touches the planet at a point fixed on it, so
// what moves by its place, such as waves and grass in the wind, holds still while the camera
// flies. The camera's own place on it is taken in 64 bits. Once the camera is far from the point a
// new one is chosen, which moves every place; `settled` goes down to 0 before that and back up
// after it, for what would jump.

/** A new point is chosen this far from the old one, in metres, and `settled` falls from the first distance on. */
const reach = { calm: 4500, end: 6000 } as const;
/** Seconds after a new point until things are settled again. */
const settling = 2;

const [east, south] = [uniform(new Vector3(1, 0, 0)).setGroup(renderGroup), uniform(new Vector3(0, 0, 1)).setGroup(renderGroup)];
/** The plane's normal. */
const rising = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
const eyePlace = uniform(new Vector2()).setGroup(renderGroup);
const eyeRise = uniform(0).setGroup(renderGroup);

/** The scene clock for shaders, in seconds. */
export const siteClock = uniform(0).setGroup(renderGroup);
/** 1 while places hold still, 0 when they are about to move. */
export const settled = uniform(1).setGroup(renderGroup);

let anchor: { body: Planet; at: WorldVec; since: number } | null = null;

/** The place of a scene position on the plane, in metres. */
export function sitePlace(position: Node<"vec3">): Node<"vec2">
{
    return siteVector(position).add(eyePlace);
}

/** A scene vector's components along the plane. */
export function siteVector(vector: Node<"vec3">): Node<"vec2">
{
    return vec2(dot(vector, east), dot(vector, south));
}

/** The height of a scene position over the plane, in metres. */
export function siteRise(position: Node<"vec3">): Node<"float">
{
    return dot(position, rising).add(eyeRise);
}

/** The scene vector for an amount across the plane. */
export function siteUp(amount: Node<"float">): Node<"vec3">
{
    return rising.mul(amount);
}

/** The scene vector for components along the plane. */
export function fromSite(vector: Node<"vec2">): Node<"vec3">
{
    return east.mul(vector.x).add(south.mul(vector.y));
}

/** Moves the plane along with the camera; call once per frame after the camera is placed, with the body it is over. */
export function updateSite(body: Planet): void
{
    const at = relative(body, eye);
    siteClock.value = clock.play;
    let away = anchor?.body === body ? Math.hypot(at.x - anchor.at.x, at.y - anchor.at.y, at.z - anchor.at.z) : Infinity;
    if (!anchor || away > reach.end)
    {
        // After a leap there is nothing in view to calm down.
        anchor = { body, at, since: away > 2 * reach.end ? -Infinity : clock.play };
        away = 0;
        const up = new Vector3(at.x, at.y, at.z).normalize();
        east.value.set(Math.abs(up.y) < 0.9 ? 0 : 1, Math.abs(up.y) < 0.9 ? 1 : 0, 0).cross(up).normalize();
        south.value.crossVectors(east.value, up);
        rising.value.copy(up);
    }
    const [x, y, z] = [at.x - anchor.at.x, at.y - anchor.at.y, at.z - anchor.at.z];
    const along = (axis: Vector3): number => x * axis.x + y * axis.y + z * axis.z;
    eyePlace.value.set(along(east.value), along(south.value));
    eyeRise.value = along(rising.value);
    settled.value = Math.min(1, Math.abs(clock.play - anchor.since) / settling, Math.max(0, (reach.end - away) / (reach.end - reach.calm)));
}
