import { attribute, cameraViewMatrix, cross, Discard, dot, float, floor, Fn, fract, fwidth, max, mix, normalGeometry, normalize, positionGeometry, property, renderGroup, smoothstep, sqrt, uniform, varying, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color, FrontSide, MeshBasicNodeMaterial, MeshStandardNodeMaterial, Vector3 } from "three/webgpu";

import type { Role } from "../palette.ts";
import { color } from "../palette.ts";
import { dissolve, valueNoise } from "../pixel-noise.ts";
import { canvas, focalLength } from "../renderer.ts";
import type { SurfaceKind } from "../terrain.ts";
import type { Atlas } from "./cards.ts";
import { cardCorner, readCard } from "./cards.ts";
import type { ObjectNodes } from "./picker.ts";
import { overlap, ringEnds, shrinkFrom } from "./rings.ts";
import { looksSteps } from "./tiles.ts";

// The materials of scattered objects in TSL: one for meshes, one for cards and one that only casts
// shadows. All read an object the same way (src/scatter/picker.ts) and are lit the same way, by
// the scene's lights and haze and the ground's rule that nothing catches the sun beyond the sunset
// line. Where two rings overlap each pixel shows one or the other, by the ground's own threshold.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;
type Vec4 = Node<"vec4">;

/** Stone by kind of planet, and what lies on it in the cold. */
const stones: Record<SurfaceKind, Role> = { earth: "rock", moon: "moonRock", desert: "desertRock" };

const stone = uniform(new Color()).setGroup(renderGroup);
const snow = uniform(new Color(color("snow"))).setGroup(renderGroup);
/** Straight up at the camera; the objects are too near for it to be another there. */
const upwards = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
const toSun = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
/** The camera's focal length in device pixels. */
const focal = uniform(1).setGroup(renderGroup);

/** Sets what every material goes by in a frame: the kind of ground, and the unit directions up and to the sun at the camera. */
export function setSurroundings(kind: SurfaceKind, up: Vector3, sunwards: Vector3): void
{
    focal.value = focalLength() * canvas.width / Math.max(canvas.clientWidth, 1);
    stone.value.set(color(stones[kind]));
    upwards.value.copy(up);
    toSun.value.copy(sunwards);
}

/** An object in the vertex shader. */
interface Standing {
    centre: Vec3;
    /** Its radius as drawn: less while it grows in and where it shrinks away. */
    radius: Float;
    /** Its distance in radii. */
    radii: Float;
    turn: Vec4;
    shape: Float;
    tint: Float;
    frost: Float;
    /** The share of the sun that reaches it: none on ground that faces away, which it stands square to if it leans with it, nor beyond the sunset line. */
    sunlit: Float;
}

function standing({ place, stance, growth }: ObjectNodes): Standing
{
    const [at, held] = [place.toVar(), stance.toVar()];
    const radii = at.xyz.length().div(at.w).toVar();
    const shown = growth.mul(smoothstep(ringEnds.card, ringEnds.card * shrinkFrom, radii)).toVar();
    const looks = held.w;
    const turn = vec4(held.xyz, sqrt(max(dot(held.xyz, held.xyz).oneMinus(), 0))).toVar();
    return {
        // It sinks as it shrinks, so its foot stays on the ground.
        centre: at.xyz.sub(upwards.mul(at.w.mul(shown.oneMinus()).mul(0.6))),
        radius: at.w.mul(shown),
        radii,
        turn,
        shape: floor(looks.div(looksSteps * looksSteps)),
        tint: fract(floor(looks.div(looksSteps)).div(looksSteps)),
        frost: fract(looks.div(looksSteps)),
        sunlit: smoothstep(-0.06, 0.02, dot(upwards, toSun)).mul(smoothstep(-0.02, 0.22, dot(turned(turn, vec3(0, 1, 0)), toSun))),
    };
}

function turned(turn: Vec4, v: Vec3): Vec3
{
    return v.add(cross(turn.xyz, cross(turn.xyz, v).add(v.mul(turn.w))).mul(2));
}

function turnedBack(turn: Vec4, v: Vec3): Vec3
{
    return turned(vec4(turn.xyz.negate(), turn.w), v);
}

/** How far a ring has given way to the next at a distance in radii, 0 to 1. */
function past(end: number, radii: Float): Float
{
    return smoothstep(end * (1 - overlap), end * (1 + overlap), radii);
}

// Worked out with the colour and read by the light after it.
const surfaceNormal = property("vec3", "scatterNormal");

// Lights a pixel of stone and gives its colour: tinted per object, darker towards the ground, where
// less sky reaches it, and white on top in the cold.
function finish(normal: Vec3, height: Float, tint: Float, frost: Float, sunlit: Float, grain: Float): Vec3
{
    const lit = normal.sub(toSun.mul(dot(normal, toSun).max(0).mul(sunlit.oneMinus())));
    surfaceNormal.assign(cameraViewMatrix.mul(vec4(lit, 0)).xyz.normalize());
    const shade = tint.mul(0.45).add(0.75).mul(grain.mul(0.22).add(1)).mul(smoothstep(-0.7, 0.5, height).mul(0.5).add(0.5));
    const white = smoothstep(0.35, 0.75, dot(normal, upwards).add(grain.mul(0.15))).mul(frost);
    return mix(stone.mul(shade), snow, white);
}

function lit(colour: () => Vec3): MeshStandardNodeMaterial
{
    const material = new MeshStandardNodeMaterial({ metalness: 0, roughness: 0.95 });
    material.colorNode = Fn(colour)();
    material.normalNode = surfaceNormal;
    return material;
}

/** The material of a ring's meshes; the near ring's stone has grain. */
export function makeMeshLook(objects: ObjectNodes, ring: "near" | "mid"): MeshStandardNodeMaterial
{
    const { centre, radius, radii, turn, tint, frost, sunlit } = standing(objects);
    const offset = turned(turn, positionGeometry).toVar();
    const [normal, height, share] = [varying(turned(turn, normalGeometry)), varying(dot(offset, upwards)), varying(radii)];
    const [shade, white, sunned, inside] = [varying(tint), varying(frost), varying(sunlit), varying(positionGeometry.mul(radius))];
    const material = lit(() =>
    {
        const n = normalize(normal).toVar();
        const grain = float(0).toVar();
        if (ring === "near")
        {
            const footprint = fwidth(inside).length().max(1e-4);
            for (const [cell, bump] of [[0.6, 0.12], [0.15, 0.16]] as const)
            {
                const shown = smoothstep(1.5, 6, float(cell).div(footprint));
                const { value, slope } = valueNoise(inside.div(cell).add(512), 1024);
                grain.addAssign(value.mul(shown).mul(0.6));
                n.subAssign(slope.mul(shown.mul(bump)));
            }
            n.assign(normalize(n));
        }
        const colour = finish(n, height, shade, white, sunned, grain).toVar();
        if (ring === "near") {Discard(dissolve.lessThan(past(ringEnds.near, share)));}
        else {Discard(dissolve.greaterThanEqual(past(ringEnds.near, share)).or(dissolve.lessThan(past(ringEnds.mid, share))));}
        return colour;
    });
    material.positionNode = centre.add(offset.mul(radius));
    return material;
}

/** The material of the far ring's cards, drawn on a square from -1 to 1. */
export function makeCardLook(objects: ObjectNodes, atlas: Atlas): MeshStandardNodeMaterial
{
    const { centre, radius, radii, turn, shape, tint, frost, sunlit } = standing(objects);
    const corner = attribute<"vec2">("corner", "vec2");
    const { offset, at } = cardCorner(atlas, corner, turnedBack(turn, normalize(centre.negate())).toVar(), shape);
    const out = turned(turn, offset).toVar();
    const wide = focal.mul(2).div(radii);
    const [where, height, share, width] = [varying(at), varying(dot(out, upwards)), varying(radii), varying(wide)];
    const [spin, shade, white, sunned] = [varying(turn), varying(tint), varying(frost), varying(sunlit)];
    const material = lit(() =>
    {
        const { normal, cover } = readCard(atlas, where, width);
        const colour = finish(turned(spin, normal), height, shade, white, sunned, float(0)).toVar();
        Discard(cover.lessThan(0.5).or(dissolve.greaterThanEqual(past(ringEnds.mid, share))));
        return colour;
    });
    material.positionNode = centre.add(out.mul(radius));
    return material;
}

/** What casts an object's shadow is this much of its size: a little inside it, so it casts none on its own lit side. */
const castShare = 0.95;

/** The material of what only casts a shadow. */
export function makeCastLook(objects: ObjectNodes): MeshBasicNodeMaterial
{
    const { centre, radius, turn } = standing(objects);
    // Three.js casts from the sides away from the light, which are under the ground here.
    const material = new MeshBasicNodeMaterial({ shadowSide: FrontSide });
    material.positionNode = centre.add(turned(turn, positionGeometry).mul(radius.mul(castShare)));
    return material;
}
