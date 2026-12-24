import { attribute, Discard, dot, float, Fn, mix, normalGeometry, normalize, positionGeometry, property, smoothstep, varying, vec2, vec3 } from "three/tsl";
import type { BufferGeometry, Node } from "three/webgpu";
import { DoubleSide, MeshBasicNodeMaterial } from "three/webgpu";

import { underLeaves } from "../forest-floor.ts";
import { fromSite, settled, siteClock, sitePlace } from "../site-frame.ts";
import { breeze, sway } from "../stillpine/breeze.ts";
import { LeafMaterial } from "../stillpine/leaf-light.ts";
import { daylight, focal, sunless, toSun, upwards } from "../surroundings.ts";
import type { Skin } from "./cards.ts";
import { bakeAtlas, cardCorner, cutout, readCard } from "./cards.ts";
import type { ScatterLayer } from "./layers.ts";
import type { LayerLook } from "./look.ts";
import { cardSquare, keepRing, snow, standing, turned, turnedBack } from "./look.ts";
import type { ObjectNodes } from "./picker.ts";
import { firstShapes } from "./rings.ts";
import { layers } from "./tiles.ts";

// How plants are drawn, trees and undergrowth alike: meshes near the camera, cards baked from
// them further out and a coarse mesh for the shadows. All bend in the same wind, let some of the
// sun through their leaves and carry snow in the cold.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;

/** One shape of plant: its meshes, in a unit sphere, and their skin. */
export interface PlantShape {
    near: BufferGeometry;
    mid: BufferGeometry;
    cast: BufferGeometry;
    skin: () => Skin;
}

/** What a layer of plants looks like. */
export interface PlantStyle {
    layer: ScatterLayer;
    shapes: readonly PlantShape[];
    /** How slow and wide the wind's waves are in them, against short grass, and how far it bends their tops, in their radii. */
    wind: { size: number; bend: number };
    /** The share of the sun that comes through a leaf. */
    transmission: number;
    /** Texels along the side of a card's view. */
    texels: number;
    /** Whether they lie flat on the ground, which a card then has to be held clear of. */
    flat: boolean;
}

// Worked out with the colour and read by the light after it.
const surfaceNormal = property("vec3", "plantNormal");
const surfaceThrough = property("float", "plantThrough");

const surfaceGlow = property("vec3", "plantGlow");

const downwind = vec2(breeze.x, breeze.z).normalize();

/** Makes a layer of plants' look and bakes its cards; needs the renderer to have started. */
export function makePlantLook({ layer, shapes, wind, transmission, texels, flat }: PlantStyle): LayerLook
{
    const { rings, rest } = layer;
    const atlas = bakeAtlas(shapes.map(({ near, skin }) => ({ geometry: near, skin })), texels);

    // Where the wind takes a point of a plant, by its offset from the middle in radii: the foot stays.
    const blown = (centre: Vec3, offset: Vec3): Vec3 =>
    {
        const height = dot(offset, upwards).add(rest).max(0);
        const push = sway(sitePlace(centre), siteClock, wind.size).add(0.5).mul(settled).mul(wind.bend / (1 + rest) ** 2);
        return offset.add(fromSite(downwind).mul(height.mul(height).mul(push)));
    };

    // Lights a pixel and gives its colour: tinted per plant, and white on top in the cold.
    const finish = (skin: Skin, normal: Vec3, tint: Float, frost: Float, sunlit: Float): Vec3 =>
    {
        surfaceNormal.assign(sunless(normal, sunlit));
        surfaceThrough.assign(skin.leaf.mul(sunlit).mul(transmission));
        // Each a little lighter or darker, and warmer or cooler, than the next.
        const shade = vec3(tint.mul(0.6).add(0.6), tint.mul(0.4).add(0.75), tint.mul(-0.2).add(1.05));
        const white = smoothstep(0.1, 0.7, dot(normal, upwards)).mul(frost);
        const colour = mix(skin.colour.mul(shade), snow, white).toVar();
        surfaceGlow.assign(colour.mul(underLeaves).mul(daylight));
        return colour;
    };

    const leafy = (colour: () => Vec3): LeafMaterial =>
    {
        const material = new LeafMaterial({ normal: surfaceNormal, transmission: surfaceThrough });
        material.side = DoubleSide;
        material.colorNode = Fn(colour)();
        material.normalNode = surfaceNormal;
        material.emissiveNode = surfaceGlow;
        return material;
    };

    const mesh = (objects: ObjectNodes, way: "near" | "mid", skin: () => Skin): LeafMaterial =>
    {
        const { centre, radius, radii, turn, tint, frost, sunlit } = standing(objects, layer, false);
        const offset = blown(centre, turned(turn, positionGeometry));
        const [normal, share, shade, white, sunned] = [varying(turned(turn, normalGeometry)), varying(radii), varying(tint), varying(frost), varying(sunlit)];
        const material = leafy(() =>
        {
            const seen = skin();
            Discard(seen.cover.lessThan(cutout));
            keepRing(way, rings, share);
            return finish(seen, normalize(normal), shade, white, sunned);
        });
        material.positionNode = centre.add(offset.mul(radius));
        return material;
    };

    const card = (objects: ObjectNodes): LeafMaterial =>
    {
        const { centre, radius, radii, turn, shape, tint, frost, sunlit } = standing(objects, layer, false);
        const corner = attribute<"vec2">("corner", "vec2");
        const { offset, at } = cardCorner(atlas, corner, turnedBack(turn, normalize(centre.negate())).toVar(), shape.sub(firstShape(layer)));
        const out = blown(centre, turned(turn, offset));
        const [where, share, width, spin] = [varying(at), varying(radii), varying(focal.mul(2).div(radii)), varying(turn)];
        // Trees that far take no shadows from each other; the lower they are lit, the more would stand in the way.
        const open = flat ? sunlit : sunlit.mul(mix(1, smoothstep(-0.7, 0.5, dot(offset, vec3(0, 1, 0))), smoothstep(1, 0.1, dot(upwards, toSun)).mul(0.7).add(0.3)));
        const [shade, white, sunned] = [varying(tint), varying(frost), varying(open)];
        const material = leafy(() =>
        {
            const seen = readCard(atlas, where, width);
            Discard(seen.cover.lessThan(cutout));
            keepRing("card", rings, share);
            return finish(seen, turned(spin, seen.normal), shade, white, sunned);
        });
        const place = centre.add(out.mul(radius));
        // Drawn nearer by a radius and smaller to match, so the ground in front doesn't hide its lower half.
        material.positionNode = flat ? place.mul(float(1).sub(float(1).div(radii.max(2)))) : place;
        return material;
    };

    const cast = (objects: ObjectNodes, skin: () => Skin): MeshBasicNodeMaterial =>
    {
        const { centre, radius, turn } = standing(objects, layer, false);
        const material = new MeshBasicNodeMaterial({ side: DoubleSide, shadowSide: DoubleSide });
        material.positionNode = centre.add(blown(centre, turned(turn, positionGeometry)).mul(radius));
        material.maskShadowNode = skin().cover.greaterThan(cutout);
        return material;
    };

    return {
        draw: (objects, way, n) =>
        {
            const shape = shapes[n ?? -1];
            if (!shape || way === "card") {return { geometry: cardSquare, material: card(objects), shaded: flat };}
            return { geometry: shape[way], material: way === "cast" ? cast(objects, shape.skin) : mesh(objects, way, shape.skin), shaded: way !== "cast" };
        },
    };
}

function firstShape(layer: ScatterLayer): number
{
    return firstShapes[layers.indexOf(layer)] ?? 0;
}
