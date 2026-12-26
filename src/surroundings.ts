import { cameraViewMatrix, dot, renderGroup, smoothstep, uniform, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Vector3 } from "three/webgpu";

import { eye } from "./origin.ts";
import { canvas, focalLength } from "./renderer.ts";
import type { Planet } from "./system.ts";
import { relative, sun } from "./system.ts";

// What whatever stands on the ground near the camera is lit by, in TSL: which way is up, where the
// sun is and how light the sky is there. Things are too near for any of it to be another at them.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;

/** Straight up at the camera. */
export const upwards = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
/** The light that comes back from the ground and the sky onto a shaded side, as a share of its colour; none without air. */
export const skyFill = uniform(0).setGroup(renderGroup);
/** The unit direction to the sun at the camera. */
export const toSun = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
/** How light the sky is, 0 in the night to 1 by day. */
export const daylight = smoothstep(-0.08, 0.3, dot(upwards, toSun));
/** The share of the sun that is above the horizon, 0 to 1. */
export const sunUp = smoothstep(-0.06, 0.02, dot(upwards, toSun));
/** The camera's focal length in device pixels. */
export const focal = uniform(1).setGroup(renderGroup);

/** Sets the surroundings for the camera's place near a body; call once per frame after the camera is placed. */
export function updateSurroundings(body: Planet): void
{
    focal.value = focalLength() * canvas.width / Math.max(canvas.clientWidth, 1);
    skyFill.value = body.atmosphere ? 0.06 : 0;
    const at = relative(body, eye);
    const light = relative(body, sun.position);
    upwards.value.set(at.x, at.y, at.z).normalize();
    toSun.value.set(light.x, light.y, light.z).normalize();
}

/** A normal in scene space as one in view space for the light, facing the sun only by the share of it that arrives. It gets shorter with that: at its full length again it would be lit as if all of it did. */
export function sunless(normal: Vec3, sunlit: Float): Vec3
{
    return cameraViewMatrix.mul(vec4(normal.sub(toSun.mul(dot(normal, toSun).max(0).mul(sunlit.oneMinus()))), 0)).xyz;
}
