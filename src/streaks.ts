import { attribute, cameraProjectionMatrix, cameraViewMatrix, clamp, float, mix, renderGroup, screenSize, uniform, varying, vec2, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { AdditiveBlending, BufferGeometry, Mesh, MeshBasicNodeMaterial } from "three/webgpu";

import { canvas } from "./renderer.ts";

// Glowing lines a few pixels wide: camera-facing quads stretched between a head and a tail in screen
// space, shaped in TSL, so they look the same on WebGPU and WebGL 2, where lines are only ever one
// pixel wide. Dust and star streaks (src/space-feel.ts) and shots, beams and sparks
// (src/combat/effect-look.ts) are made of them.

type Vec3 = Node<"vec3">;
type Vec4 = Node<"vec4">;
type Float = Node<"float">;

/** A quad's corner: x is 0 at the head and 1 at the tail, y is -1 and 1 across. */
export const corner = attribute("corner", "vec2");
/** How close to the camera a streak may come; the part nearer is cut off, in metres. */
const nearest = 0.5;

/** A streak's clip position, and how far along from head (0) to tail (1) a fragment lies. */
export interface Streak {
    position: Vec4;
    along: Float;
}

// A band `width` device pixels wide from head to tail, with half a width added at each end so a
// quad whose ends meet is a square. Whichever end is behind the camera is pulled forward to the
// near side; with both behind it, the quad is dropped.
/** The streak between two scene positions, `width` device pixels wide. */
export function streak(head: Vec3, tail: Vec3, width: Float): Streak
{
    const h = cameraViewMatrix.mul(vec4(head, 1)).xyz;
    const t = cameraViewMatrix.mul(vec4(tail, 1)).xyz;
    const headIn = h.z.lessThan(-nearest);
    const tailIn = t.z.lessThan(-nearest);
    const cut = clamp(h.z.add(nearest).div(h.z.sub(t.z)), 0, 1);
    const start = headIn.select(float(0), cut);
    const end = tailIn.select(float(1), cut);
    const clipHead = cameraProjectionMatrix.mul(vec4(mix(h, t, start), 1));
    const clipTail = cameraProjectionMatrix.mul(vec4(mix(h, t, end), 1));
    const half = screenSize.mul(0.5);
    const span = clipTail.xy.div(clipTail.w).sub(clipHead.xy.div(clipHead.w)).mul(half);
    const length = span.length();
    const along = length.greaterThan(1e-3).select(span.div(length), vec2(1, 0));
    const across = vec2(along.y.negate(), along.x);
    const clip = mix(clipHead, clipTail, corner.x);
    const offset = across.mul(corner.y).add(along.mul(corner.x.mul(2).sub(1))).mul(width.mul(0.5));
    const placed = vec4(clip.xy.add(offset.div(half).mul(clip.w)), clip.z, clip.w);
    return {
        position: headIn.or(tailIn).select(placed, vec4(2, 2, 2, 1)),
        along: varying(mix(start, end, corner.x)),
    };
}

/** A mesh of streaks that adds its light to what is behind it. */
export function additive(renderOrder: number, vertex: Vec4, colour: Vec4): Mesh
{
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: AdditiveBlending });
    material.vertexNode = vertex;
    material.colorNode = colour;
    return Object.assign(new Mesh(new BufferGeometry(), material), { frustumCulled: false, renderOrder });
}

/** Device pixels per CSS pixel, for widths. */
export const pixelRatio = uniform(1).setGroup(renderGroup);

/** Follows a change of the canvas's size; call once per frame. */
export function updateStreaks(): void
{
    pixelRatio.value = canvas.width / Math.max(canvas.clientWidth, 1);
}
