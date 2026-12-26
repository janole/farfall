import { cross, Discard, dot, floor, fract, max, renderGroup, smoothstep, sqrt, uniform, vec3, vec4 } from "three/tsl";
import type { Material, Node } from "three/webgpu";
import { BufferAttribute, BufferGeometry, Color } from "three/webgpu";

import { color } from "../palette.ts";
import { dissolve } from "../pixel-noise.ts";
import type { StoneSet } from "../soil-types.ts";
import { stoneSets } from "../soil-types.ts";
import { sunUp, toSun, upwards } from "../surroundings.ts";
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

/** The rock types of the planet the camera is at (src/soil-types.ts). */
const stones = [0, 1, 2, 3].map(() => uniform(new Color()).setGroup(renderGroup));

/** The colour of one of the planet's rock types, by its place among them. */
export function stoneOf(kind: Float): Vec3
{
    const [common, first, second, third] = stones.map(({ rgb }) => rgb) as [Vec3, Vec3, Vec3, Vec3];
    return kind.lessThan(0.5).select(common, kind.lessThan(1.5).select(first, kind.lessThan(2.5).select(second, third)));
}
/** What lies on things in the cold. */
export const snow = uniform(new Color(color("snow"))).setGroup(renderGroup);

/** Sets the rock types for the planet the camera is at. */
export function setStones(set: StoneSet): void
{
    stoneSets[set].forEach(({ rock }, n) => stones[n]?.value.set(color(rock)));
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
        sunlit: leaning ? sunUp.mul(smoothstep(-0.02, 0.22, dot(turned(turn, vec3(0, 1, 0)), toSun))) : sunUp,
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
