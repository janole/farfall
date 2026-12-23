import { float, mix, smoothstep, texture, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from "three/webgpu";

import { createRandom } from "./random.ts";

// The forest floor itself: humus with fallen needles, green cushions of moss in the damp and peat
// where it is wet. From Stillpine; see README.md.

type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;

/** The floor's colours, each from its dark to its light. */
export interface DuffColours {
    humus: readonly [Vec3, Vec3];
    moss: readonly [Vec3, Vec3];
    needles: Vec3;
    peat: Vec3;
}

/** A pixel of floor: its colour, and its slope along the plane its place is on. */
export interface Duff {
    colour: Vec3;
    slope: Vec2;
}

/** Makes the floor by place (metres on a plane that lies still), how that changes to the next pixel across and down, and wetness, from 0 to 1 and on to 2 for peat. */
export function makeDuff(seed: number, colours: DuffColours): (place: Vec2, across: Vec2, down: Vec2, wet: Float) => Duff
{
    const map = duffMap(seed);
    return (place, across, down, wet) =>
    {
        const read = (at: Vec2, scale: number): Node<"vec4"> => texture(map, at.mul(scale)).grad(across.mul(scale), down.mul(scale));
        const fine = read(place, 0.56).toVar();
        const coarse = read(place.yx, 0.113).toVar();
        const cushion = read(place, 0.031).toVar();
        const tuft = coarse.r.add(cushion.r).add(fine.r).sub(1.5).toVar();
        const cover = smoothstep(0.09, 0.8, wet.add(tuft.mul(0.86))).toVar();
        const humus = mix(...colours.humus, coarse.g);
        const green = mix(...colours.moss, cushion.b);
        const floor = mix(humus, green, cover).mul(tuft.mul(0.76).add(0.94).max(0.28));
        const needles = fine.a.mul(coarse.g.add(0.35)).mul(cover.mul(-0.55).add(1));
        const litter = mix(floor, colours.needles, needles);
        const peat = colours.peat.mul(coarse.g.add(0.65));
        return {
            colour: mix(litter, peat, smoothstep(1, 2, wet)),
            slope: vec2(fine.g.add(coarse.b), fine.b.add(coarse.g)).sub(float(1)).mul(0.39),
        };
    };
}

// Mip-filter the grain and slender needles together. Wrap strokes crossing a tile edge.
function duffMap(seed: number): DataTexture
{
    const random = createRandom(seed + 317);
    const size = 512;
    const pixels = new Uint8Array(size * size * 4);
    for (let i = 0; i < pixels.length; i += 4)
    {
        pixels[i] = random() * 255;
        pixels[i + 1] = random() * 255;
        pixels[i + 2] = random() * 255;
    }
    for (let i = 0; i < 1450; i++)
    {
        const x = random() * size;
        const y = random() * size;
        const angle = random() * Math.PI * 2;
        const length = 7 + random() * 15;
        const tone = 105 + random() * 145;
        for (let j = 0; j < length; j += 0.5)
        {
            const u = Math.floor(x + j * Math.cos(angle) + size) % size;
            const v = Math.floor(y + j * Math.sin(angle) + size) % size;
            pixels[4 * (u + v * size) + 3] = tone;
        }
    }
    const map = new DataTexture(pixels, size, size);
    map.wrapS = map.wrapT = RepeatWrapping;
    map.magFilter = LinearFilter;
    map.minFilter = LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    return map;
}
