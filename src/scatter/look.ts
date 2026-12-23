import { cameraViewMatrix, cross, Discard, dot, floor, fract, max, renderGroup, smoothstep, sqrt, uniform, vec3, vec4 } from "three/tsl";
import type { Material, Node } from "three/webgpu";
import { BufferAttribute, BufferGeometry, Color, Vector3 } from "three/webgpu";

import type { Role } from "../palette.ts";
import { color } from "../palette.ts";
import { dissolve } from "../pixel-noise.ts";
import { canvas, focalLength } from "../renderer.ts";
import type { SurfaceKind } from "../terrain.ts";
import type { Rings, ScatterLayer } from "./layers.ts";
import type { ObjectNodes } from "./picker.ts";
import type { Way } from "./rings.ts";
import { overlap, shrinkFrom } from "./rings.ts";
import { looksSteps } from "./tiles.ts";

// What every scattered object's material shares, in TSL: how it reads its object
// (src/scatter/picker.ts), where it stands and how it hands over from ring to ring. Where two rings
// overlap each pixel shows one or the other, by the ground's own threshold. All are lit by the
// scene's lights and haze, and by the ground's rule that nothing catches the sun beyond the sunset
// line. Each layer has a look of its own: src/scatter/rock-look.ts, src/scatter/plant-look.ts.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;
type Vec4 = Node<"vec4">;

/** Stone by kind of planet. */
const stones: Record<SurfaceKind, Role> = { earth: "rock", moon: "moonRock", desert: "desertRock" };

/** The stone of the planet the camera is at. */
export const stone = uniform(new Color()).setGroup(renderGroup);
/** What lies on things in the cold. */
export const snow = uniform(new Color(color("snow"))).setGroup(renderGroup);
/** Straight up at the camera; the objects are too near for it to be another there. */
export const upwards = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
/** The light that comes back from the ground and the sky onto a stone's shaded side, as a share of its colour; none without air. */
export const skyFill = uniform(0).setGroup(renderGroup);
/** The unit direction to the sun at the camera. */
export const toSun = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
/** How light the sky is, 0 in the night to 1 by day. */
export const daylight = smoothstep(-0.08, 0.3, dot(upwards, toSun));
/** The camera's focal length in device pixels. */
export const focal = uniform(1).setGroup(renderGroup);

/** Sets what every material goes by in a frame: the kind of ground, and the unit directions up and to the sun at the camera. */
export function setSurroundings(kind: SurfaceKind, up: Vector3, sunwards: Vector3): void
{
    focal.value = focalLength() * canvas.width / Math.max(canvas.clientWidth, 1);
    stone.value.set(color(stones[kind]));
    skyFill.value = kind === "moon" ? 0 : 0.06;
    upwards.value.copy(up);
    toSun.value.copy(sunwards);
}

/** An object in the vertex shader. */
export interface Standing {
    centre: Vec3;
    /** Its radius as drawn: less while it grows in and where it shrinks away. */
    radius: Float;
    /** Its distance in radii. */
    radii: Float;
    turn: Vec4;
    shape: Float;
    tint: Float;
    frost: Float;
    /** The share of the sun that reaches it: none beyond the sunset line, nor on a leaning one's ground where that faces away. */
    sunlit: Float;
}

/** Reads an object of a layer; `leaning` ones are out of the sun where the ground they stand square to faces away from it. */
export function standing({ place, stance, growth }: ObjectNodes, { rings, rest }: ScatterLayer, leaning: boolean): Standing
{
    const [at, held] = [place.toVar(), stance.toVar()];
    const radii = at.xyz.length().div(at.w).toVar();
    const shown = growth.mul(smoothstep(rings.card, rings.card * shrinkFrom, radii)).toVar();
    const looks = held.w;
    const day = smoothstep(-0.06, 0.02, dot(upwards, toSun));
    const turn = vec4(held.xyz, sqrt(max(dot(held.xyz, held.xyz).oneMinus(), 0))).toVar();
    return {
        // It sinks as it shrinks, so its foot stays on the ground.
        centre: at.xyz.sub(upwards.mul(at.w.mul(shown.oneMinus()).mul(rest))),
        radius: at.w.mul(shown),
        radii,
        turn,
        shape: floor(looks.div(looksSteps * looksSteps)),
        tint: fract(floor(looks.div(looksSteps)).div(looksSteps)),
        frost: fract(looks.div(looksSteps)),
        sunlit: leaning ? day.mul(smoothstep(-0.02, 0.22, dot(turned(turn, vec3(0, 1, 0)), toSun))) : day,
    };
}

/** A vector turned by a unit quaternion. */
export function turned(turn: Vec4, v: Vec3): Vec3
{
    return v.add(cross(turn.xyz, cross(turn.xyz, v).add(v.mul(turn.w))).mul(2));
}

/** A vector turned the other way. */
export function turnedBack(turn: Vec4, v: Vec3): Vec3
{
    return turned(vec4(turn.xyz.negate(), turn.w), v);
}

/** How far a ring has given way to the next at a distance in radii, 0 to 1. */
export function past(end: number, radii: Float): Float
{
    return smoothstep(end * (1 - overlap), end * (1 + overlap), radii);
}

/** The scatter's normal, scene space: without what faces the sun where none reaches it, for the light. */
export function sunless(normal: Vec3, sunlit: Float): Vec3
{
    return cameraViewMatrix.mul(vec4(normal.sub(toSun.mul(dot(normal, toSun).max(0).mul(sunlit.oneMinus()))), 0)).xyz.normalize();
}

/** Drops a pixel of a ring that shows a neighbouring ring instead; every distance in radii belongs to one. */
export function keepRing(way: "near" | "mid" | "card", { near, mid }: Rings, radii: Float): void
{
    if (way !== "near") {Discard(dissolve.greaterThanEqual(past(way === "mid" ? near : mid, radii)));}
    if (way !== "card") {Discard(dissolve.lessThan(past(way === "near" ? near : mid, radii)));}
}

/** What one list is drawn with. */
export interface Drawn {
    geometry: BufferGeometry;
    material: Material;
    /** Whether shadows fall on it. */
    shaded: boolean;
}

/** How a layer's objects are drawn: the geometry and material for a way, for one of its shapes or, as cards, for all. */
export interface LayerLook {
    draw: (objects: ObjectNodes, way: Way, shape: number | null) => Drawn;
}

/** The square a card is drawn on, its corners from -1 to 1. */
export const cardSquare: BufferGeometry = (() =>
{
    const square = new BufferGeometry();
    // The place is worked out from the corner; three.js wants a position to count vertices by.
    square.setAttribute("position", new BufferAttribute(new Float32Array(12), 3));
    square.setAttribute("normal", new BufferAttribute(new Float32Array(12), 3));
    square.setAttribute("corner", new BufferAttribute(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 2));
    square.setIndex([0, 1, 2, 2, 1, 3]);
    return square;
})();
