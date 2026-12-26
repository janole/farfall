import { attribute, dFdx, dFdy, Discard, dot, float, floor, Fn, fract, fwidth, mix, normalGeometry, normalize, positionGeometry, property, smoothstep, varying } from "three/tsl";
import type { Node } from "three/webgpu";
import { FrontSide, MeshBasicNodeMaterial, MeshStandardNodeMaterial } from "three/webgpu";

import { features } from "../features.ts";
import { valueNoise } from "../pixel-noise.ts";
import { soilLoaded, soilOn } from "../soil.ts";
import { daylight, focal, skyFill, sunless, upwards } from "../surroundings.ts";
import type { Atlas } from "./cards.ts";
import { bakeAtlas, cardCorner, readCard } from "./cards.ts";
import type { LayerLook } from "./look.ts";
import { cardSquare, keepRing, snow, standing, stoneOf, turned, turnedBack } from "./look.ts";
import type { ObjectNodes } from "./picker.ts";
import { rockShapes } from "./rock-shapes.ts";
import { rocks, stoneKinds } from "./rocks.ts";

// The rocks' materials: one for meshes, one for cards and one that only casts shadows.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;

// Worked out with the colour and read by the light after it.
const surfaceNormal = property("vec3", "scatterNormal");
const surfaceGlow = property("vec3", "scatterGlow");

// Lights a pixel of stone and gives its colour: tinted per object, darker towards the ground, where
// less sky reaches it, and white on top in the cold.
function finish(normal: Vec3, height: Float, tint: Float, frost: Float, sunlit: Float, grain: Float): Vec3
{
    surfaceNormal.assign(sunless(normal, sunlit));
    const own = tint.mul(stoneKinds).toVar();
    const shade = fract(own).mul(0.4).add(0.9).mul(grain.mul(0.22).add(1)).mul(smoothstep(-0.7, 0.5, height).mul(0.5).add(0.5));
    const white = smoothstep(0.35, 0.75, dot(normal, upwards).add(grain.mul(0.15))).mul(frost);
    const colour = mix(stoneOf(floor(own)).mul(shade), snow, white).toVar();
    surfaceGlow.assign(colour.mul(skyFill).mul(daylight));
    return colour;
}

function lit(colour: () => Vec3): MeshStandardNodeMaterial
{
    const material = new MeshStandardNodeMaterial({ metalness: 0, roughness: 0.95 });
    material.colorNode = Fn(colour)();
    material.normalNode = surfaceNormal;
    material.emissiveNode = surfaceGlow;
    return material;
}

/** The material of a ring's meshes; the near ring's stone has grain. */
function makeMeshLook(objects: ObjectNodes, ring: "near" | "mid"): MeshStandardNodeMaterial
{
    const { centre, radius, radii, turn, tint, frost, sunlit } = standing(objects, rocks, true);
    const offset = turned(turn, positionGeometry).toVar();
    const [normal, height, share] = [varying(turned(turn, normalGeometry)), varying(dot(offset, upwards)), varying(radii)];
    const [shade, white, sunned, inside] = [varying(tint), varying(frost), varying(sunlit), varying(positionGeometry.mul(radius))];
    const [spin, facing] = [varying(turn), varying(normalGeometry)];
    const material = lit(() =>
    {
        const n = normalize(normal).toVar();
        const grain = float(0).toVar();
        if (ring === "near")
        {
            const footprint = fwidth(inside).length().max(1e-4);
            for (const [cell, bump] of [[0.6, 0.12], [0.15, 0.16]] as const)
            {
                const shown = smoothstep(1.5, 6, float(cell).div(footprint)).mul(features.scannedSoil ? soilLoaded.oneMinus() : 1);
                const { value, slope } = valueNoise(inside.div(cell).add(512), 1024);
                grain.addAssign(value.mul(shown).mul(0.6));
                n.subAssign(slope.mul(shown.mul(bump)));
            }
            if (features.scannedSoil)
            {
                // The scan of bare rock, laid on in the rock's own frame so that it turns with it.
                const scan = soilOn({ shares: { rock: float(1) }, open: float(1), mean: footprint, place: inside, across: dFdx(inside), down: dFdy(inside), normal: normalize(facing) });
                grain.addAssign(scan.light.sub(1).mul(2.2));
                n.subAssign(turned(normalize(spin), scan.slope));
            }
            n.assign(normalize(n));
        }
        const colour = finish(n, height, shade, white, sunned, grain).toVar();
        keepRing(ring, rocks.rings, share);
        return colour;
    });
    material.positionNode = centre.add(offset.mul(radius));
    return material;
}

/** The material of the far ring's cards, drawn on a square from -1 to 1. */
function makeCardLook(objects: ObjectNodes, atlas: Atlas): MeshStandardNodeMaterial
{
    const { centre, radius, radii, turn, shape, tint, frost, sunlit } = standing(objects, rocks, true);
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
        Discard(cover.lessThan(0.5));
        keepRing("card", rocks.rings, share);
        return colour;
    });
    material.positionNode = centre.add(out.mul(radius));
    return material;
}

/** What casts an object's shadow is this much of its size: a little inside it, so it casts none on its own lit side. */
const castShare = 0.95;

/** The material of what only casts a shadow. */
function makeCastLook(objects: ObjectNodes): MeshBasicNodeMaterial
{
    const { centre, radius, turn } = standing(objects, rocks, true);
    // Three.js casts from the sides away from the light, which are under the ground here.
    const material = new MeshBasicNodeMaterial({ shadowSide: FrontSide });
    material.positionNode = centre.add(turned(turn, positionGeometry).mul(radius.mul(castShare)));
    return material;
}

/** The rocks' look, baked for its cards; needs the renderer to have started. */
export function makeRockLook(): LayerLook
{
    const shapes = rockShapes();
    const atlas = bakeAtlas(shapes.map(({ near }) => ({ geometry: near })), 32);
    return {
        draw: (objects, way, n) =>
        {
            const shape = shapes[n ?? -1];
            if (!shape || way === "card") {return { geometry: cardSquare, material: makeCardLook(objects, atlas), shaded: false };}
            if (way === "cast") {return { geometry: shape.mid, material: makeCastLook(objects), shaded: false };}
            return { geometry: shape[way], material: makeMeshLook(objects, way), shaded: true };
        },
    };
}
