import { dot, float, If, mix, smoothstep, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

import { tone } from "./ground-colour.ts";
import { valueNoise } from "./pixel-noise.ts";
import { shrinkFrom } from "./scatter/rings.ts";
import { trees } from "./scatter/trees.ts";
import { fromSite, settled } from "./site-frame.ts";
import { makeDuff } from "./stillpine/duff.ts";
import { daylight, sunUp, toSun, upwards } from "./surroundings.ts";
import { detailPeriod } from "./terrain.ts";

// The ground under trees, near the camera: humus with fallen needles, moss where it is damp.
// Further off it fades into the forest's own ground colour, which stands for the trees as well: from
// where the drawn trees thin out it is lumpy, as crowns are, until they are finer than a pixel.

type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;

/** What reaches a plant by day besides the sun, as a share of its colour: from the sky above, a little blue, and from the ground and the leaves below. */
const fromAbove = [0.36, 0.38, 0.4] as const;
const fromBelow = [0.27, 0.26, 0.18] as const;
/** The same for the ground under trees, which much of the sky doesn't reach. */
export const underLeaves = 0.24;

/** The light of the sky and the ground on a plant by day, as a share of its colour, half as much with the sun low; the normal is in scene space. */
export function openLight(normal: Vec3): Vec3
{
    return mix(vec3(...fromBelow), vec3(...fromAbove), smoothstep(-1, 1, dot(normal, upwards))).mul(daylight).mul(smoothstep(0, 0.6, dot(upwards, toSun)).mul(0.5).add(0.5));
}

/** The shade of leaves by their tint, 0 dark and cool to 1 light and warm. */
export function leafShade(tint: Float): Vec3
{
    return vec3(tint.mul(0.46).add(0.71), tint.mul(0.36).add(0.77), tint.mul(-0.08).add(0.93));
}

/** How directly a pixel at a place in the scene is seen against the sun, 0 to 1: leaves there let more of its light through to the eye. */
export function againstSun(at: Vec3): Float
{
    return dot(at.normalize(), toSun).max(0).pow(4);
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
/** And a group of trees, which divides it too. */
const groupCell = 64;
/** How dark the ground is between crowns that are drawn, against its colour as a whole forest's: the litter in their shade, a little brown. */
const beneath = [0.62, 0.52, 0.5] as const;
/** What crowns seen against the sun let through, as a share of their colour. */
const glowing = [0.26, 0.23, 0.08] as const;

/** A pixel of ground the floor may lie on. */
export interface FloorPixel {
    /** How much of a forest's ground it is, 0 to 1. */
    wooded: Float;
    /** The share of its trees that have broad leaves. */
    broad: Float;
    /** The tint its trees have in common. */
    tint: Float;
    /** The climate's moisture. */
    moisture: Float;
    /** The metres it covers along its longer side, and on average of both, which is far less at a slant. */
    footprint: Float;
    mean: Float;
    /** Its place in the scene, in metres from the camera. */
    at: Vec3;
    /** Its place in the patch's detail coordinates, in metres. */
    detail: Vec3;
    /** Its place on the site's plane, and how that changes to the next pixel across and down. */
    place: Vec2;
    across: Vec2;
    down: Vec2;
}

/** Makes the forest floor: from a pixel, its colour, its slope in the scene, how much of the ground it covers how much lighter or darker the trees make the rest, and what sun its crowns let through, as a share of the colour. */
export function makeForestFloor(): (pixel: FloorPixel) => { colour: Vec3; slope: Vec3; share: Float; crowned: Vec3; glow: Vec3 }
{
    const duff = makeDuff(3, { humus: [tone("humusDark"), tone("humus")], moss: [tone("mossDark"), tone("moss")], needles: tone("fallenNeedles"), leaves: [tone("fallenLeavesDark"), tone("fallenLeaves")], peat: tone("peat") });
    return ({ wooded, broad, tint, moisture, footprint, mean, at, detail, place, across, down }) =>
    {
        const share = smoothstep(0.35, 0.04, footprint).mul(smoothstep(0.12, 0.25, wooded)).mul(settled).toVar();
        const [colour, slope] = [vec3(0).toVar(), vec2(0).toVar()];
        If(share.greaterThan(0), () =>
        {
            const floor = duff(place, across, down, smoothstep(0.5, 0.95, moisture).mul(broad.mul(-0.5).add(1)), broad);
            colour.assign(floor.colour.mul(0.8));
            slope.assign(floor.slope);
            // It ends in tufts and tongues: its own grain says where it still lies at the edge.
            share.mulAssign(smoothstep(0.36, 0.64, smoothstep(0.1, 0.9, wooded).add(floor.grain.mul(0.7))));
        });
        const [lumps, relief] = [float(1).toVar(), fromSite(slope).mul(share).toVar()];
        const thick = smoothstep(0.3, 0.8, wooded).toVar();
        const painted = smoothstep(crowns.from, crowns.to, at.length()).mul(thick).toVar();
        const far = painted.mul(smoothstep(1.2, 0.5, mean.div(crownCell))).toVar();
        If(far.greaterThan(0), () =>
        {
            const { value, slope: side } = valueNoise(detail.div(crownCell), detailPeriod / crownCell);
            // The trees they take over from are lighter than the ground's colour, with darker gaps between.
            lumps.addAssign(value.mul(0.55).add(0.15).mul(far));
            relief.addAssign(side.mul(far.mul(0.35)));
        });
        const grouped = painted.mul(smoothstep(1.2, 0.5, mean.div(groupCell))).toVar();
        If(grouped.greaterThan(0), () =>
        {
            lumps.addAssign(valueNoise(detail.div(groupCell), detailPeriod / groupCell).value.mul(grouped).mul(0.25));
        });
        const shaded = mix(vec3(1), vec3(...beneath), thick.sub(painted));
        return { colour, slope: relief, share, crowned: mix(vec3(1), leafShade(tint).div(leafShade(float(0.5))), wooded).mul(lumps).mul(shaded), glow: vec3(...glowing).mul(againstSun(at)).mul(sunUp).mul(painted) };
    };
}
