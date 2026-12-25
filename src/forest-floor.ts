import { float, If, mix, smoothstep, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

import { tone } from "./ground-colour.ts";
import { valueNoise } from "./pixel-noise.ts";
import { shrinkFrom } from "./scatter/rings.ts";
import { trees } from "./scatter/trees.ts";
import { fromSite, settled } from "./site-frame.ts";
import { makeDuff } from "./stillpine/duff.ts";
import { detailPeriod } from "./terrain.ts";

// The ground under trees, near the camera: humus with fallen needles, moss where it is damp.
// Further off it fades into the forest's own ground colour, which stands for the trees as well: from
// where the drawn trees thin out it is lumpy, as crowns are, until they are finer than a pixel.

type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;

/** The light that leaves pass round among themselves by day, as a share of a surface's colour: without it woods would be black in their own shade. */
export const underLeaves = 0.16;

/** The shade of leaves by their tint, 0 dark and cool to 1 light and warm. */
export function leafShade(tint: Float): Vec3
{
    return vec3(tint.mul(0.6).add(0.6), tint.mul(0.4).add(0.75), tint.mul(-0.2).add(1.05));
}

/**
 * From this far on, in metres, the ground stands for the trees' crowns, in full from the second
 * distance on: from where the middle size of trees starts to shrink away until the big ones, most
 * of which are near the least of their size, are gone.
 */
const crowns = (() =>
{
    const [big, middle] = trees.classes;
    return { from: (middle?.radius[0] ?? 0) * trees.rings.card * shrinkFrom, to: (big?.radius[0] ?? 0) * trees.rings.card };
})();
/** How wide a crown is, in metres; it divides detailPeriod. */
const crownCell = 16;

/** A pixel of ground the floor may lie on. */
export interface FloorPixel {
    /** How much of a forest's ground it is, 0 to 1. */
    wooded: Float;
    /** The tint its trees have in common. */
    tint: Float;
    /** The climate's moisture. */
    moisture: Float;
    /** The metres it covers along its longer side, and on average of both, which is far less at a slant. */
    footprint: Float;
    mean: Float;
    /** Its distance from the camera, in metres. */
    away: Float;
    /** Its place in the patch's detail coordinates, in metres. */
    detail: Vec3;
    /** Its place on the site's plane, and how that changes to the next pixel across and down. */
    place: Vec2;
    across: Vec2;
    down: Vec2;
}

/** Makes the forest floor: from a pixel, its colour, its slope in the scene, how much of the ground it covers and how much lighter or darker the trees make the rest. */
export function makeForestFloor(): (pixel: FloorPixel) => { colour: Vec3; slope: Vec3; share: Float; crowned: Vec3 }
{
    const duff = makeDuff(3, { humus: [tone("humusDark"), tone("humus")], moss: [tone("mossDark"), tone("moss")], needles: tone("fallenNeedles"), peat: tone("peat") });
    return ({ wooded, tint, moisture, footprint, mean, away, detail, place, across, down }) =>
    {
        const share = smoothstep(0.35, 0.04, footprint).mul(smoothstep(0.25, 0.8, wooded)).mul(settled).toVar();
        const [colour, slope] = [vec3(0).toVar(), vec2(0).toVar()];
        If(share.greaterThan(0), () =>
        {
            const floor = duff(place, across, down, smoothstep(0.5, 0.95, moisture));
            colour.assign(floor.colour);
            slope.assign(floor.slope);
        });
        const [lumps, relief] = [float(1).toVar(), fromSite(slope).mul(share).toVar()];
        const far = smoothstep(crowns.from, crowns.to, away).mul(smoothstep(1.2, 0.5, mean.div(crownCell))).mul(smoothstep(0.3, 0.8, wooded)).toVar();
        If(far.greaterThan(0), () =>
        {
            const { value, slope: side } = valueNoise(detail.div(crownCell), detailPeriod / crownCell);
            // The trees they take over from are lighter than the ground's colour, with darker gaps between.
            lumps.addAssign(value.mul(0.55).add(0.15).mul(far));
            relief.addAssign(side.mul(far.mul(0.35)));
        });
        return { colour, slope: relief, share, crowned: mix(vec3(1), leafShade(tint).div(leafShade(float(0.5))), wooded).mul(lumps) };
    };
}
