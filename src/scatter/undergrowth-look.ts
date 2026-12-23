import { attribute, float, luminance, varying } from "three/tsl";

import { tone } from "../ground-colour.ts";
import type { Role } from "../palette.ts";
import type { ClumpDetail, FloorKind } from "../stillpine/floor-shape.ts";
import { floorPatch } from "../stillpine/floor-shape.ts";
import type { LayerLook } from "./look.ts";
import type { PlantShape } from "./plant-look.ts";
import { makePlantLook } from "./plant-look.ts";
import { undergrowth, undergrowthKinds } from "./undergrowth.ts";

// The undergrowth's shapes and skins: Stillpine's patches of clumps, in this planet's colours.

/** A patch's meshes: what grows, its colour, its clumps, how it is built near and further off, and about the mean brightness of its vertex colours. */
const kinds: Record<typeof undergrowthKinds[number], { grows: FloorKind; colour: Role; clumps: number; near: ClumpDetail; mid: ClumpDetail; mean: number }> = {
    grass: { grows: "grass", colour: "grassBlades", clumps: 46, near: { stems: 19, parts: 3, broad: 1.6 }, mid: { stems: 7, parts: 1, broad: 5 }, mean: 0.36 },
    bilberry: { grows: "bilberry", colour: "bilberryLeaves", clumps: 16, near: { stems: 11, parts: 8, broad: 1.2 }, mid: { stems: 6, parts: 4, broad: 2.2 }, mean: 0.13 },
    straw: { grows: "grass", colour: "strawBlades", clumps: 14, near: { stems: 19, parts: 3, broad: 1.6 }, mid: { stems: 8, parts: 1, broad: 5 }, mean: 0.36 },
};

/** Metres from a patch's middle to its rim before it is scaled into the unit sphere. */
const patchRadius = 1.35;

/** The undergrowth's look; needs the renderer to have started. */
export function makeUndergrowthLook(): LayerLook
{
    const shapes = undergrowthKinds.map((kind, n): PlantShape =>
    {
        const { grows, colour, clumps, near: nearDetail, mid: midDetail, mean } = kinds[kind];
        const own = tone(colour);
        const build = (detail: ClumpDetail): PlantShape["near"] => floorPatch(grows, 5 + 71 * n, patchRadius, clumps, detail).scale(1 / patchRadius, 1 / patchRadius, 1 / patchRadius);
        const mid = build(midDetail);
        return {
            near: build(nearDetail),
            mid,
            cast: mid,
            skin: () => ({ colour: own.mul(luminance(varying(attribute<"vec3">("color", "vec3"))).div(mean)), cover: float(1), leaf: float(1) }),
        };
    });
    return makePlantLook({ layer: undergrowth, shapes, wind: { size: 1, bend: 0.05 }, transmission: 0.7, texels: 64, flat: true });
}
