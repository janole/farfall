import { dot, If, max, mix, normalize, reflect, smoothstep, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

import { airTo, exposed } from "./air.ts";
import { tone } from "./ground-colour.ts";
import { fromSite, settled, siteClock } from "./site-frame.ts";
import { absorption, throughWater, waterFresnel } from "./stillpine/water-optics.ts";
import { skyOverBank, waterSurface } from "./stillpine/water-surface.ts";

// Open water near the camera, with Stillpine's lake: waves of a wind sea over fine ripples, the bed
// seen through water that takes light out by depth, and the sky's own light on top. A forest's lakes
// are brown with tannin and mirror the dark of the trees round them; the sea is clear and its waves are
// longer. Further off, where waves are finer than a pixel, the ground's plain water takes over.

type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;

/** The metres a pixel covers from which on the plain water is all there is, and where it starts to come in. */
const fades = { from: 8, to: 80 } as const;
/** The sea's waves are this many times as long as a lake's. */
const seaScale = 5;
/** How high trees round a lake stand, in metres, for what the water mirrors. */
const bankHeight = 14;

const lakeBody = tone("lakeBody");
const seaBody = tone("seaBody");
const lakeBank = tone("lakeBank");

/** A pixel of water. */
export interface WaterSpot {
    /** The unit direction straight up. */
    up: Vec3;
    /** The unit direction from the pixel to the camera. */
    towards: Vec3;
    /** How deep it is, in metres. */
    depth: Float;
    /** The bed's colour, dry. */
    bed: Vec3;
    /** Uphill on the bed, in metres per metre. */
    slope: Vec3;
    /** 1 on the sea, 0 on lakes. */
    salt: Float;
    /** How much of a forest's ground is round it, 0 to 1. */
    wooded: Float;
    /** 1 on open water, 0 on land. */
    sea: Float;
    footprint: Float;
    /** Its place on the site's plane, and how that changes to the next pixel across and down. */
    place: Vec2;
    across: Vec2;
    down: Vec2;
}

/** What water looks like at a pixel. */
export interface WaterLook {
    /** What comes from in it. */
    colour: Vec3;
    /** What it mirrors, as light of its own. */
    mirrored: Vec3;
    normal: Vec3;
    roughness: Float;
    /** How much of the pixel is drawn this way rather than the plain one, 0 to 1. */
    share: Float;
}

/** Looks at a pixel of water. */
export function livingWater({ up, towards, depth, bed, slope, salt, wooded, sea, footprint, place, across, down }: WaterSpot): WaterLook
{
    const share = smoothstep(fades.to, fades.from, footprint).mul(sea).toVar();
    const [colour, mirrored, normal, roughness] = [vec3(0).toVar(), vec3(0).toVar(), vec3(up).toVar(), dot(up, up).toVar()];
    If(share.greaterThan(0), () =>
    {
        // Waves die out in the shallows.
        const gain = smoothstep(0.05, 1.2, depth).mul(0.8).add(0.2).mul(settled);
        const waves = waterSurface({ wind: 1, fetch: 400, seed: 7 }, { place, across, down, clock: siteClock, scale: mix(1, seaScale, salt), gain });
        normal.assign(normalize(fromSite(waves.normal.xz).add(up.mul(waves.normal.y))));
        // A wave's far side can't be seen, whatever its normal says.
        const cosine = dot(normal, towards).max(0.02).toVar();
        const tint = mix(vec3(...absorption.humic).mul(mix(0.45, 1, wooded)), vec3(...absorption.clear), salt);
        const scatter = mix(lakeBody, seaBody, salt);
        const inside = throughWater(bed, scatter, depth, cosine, tint);

        const ray = reflect(towards.negate(), normal).toVar();
        const rise = dot(ray, up).toVar();
        // What goes down meets another wave, which mirrors the sky low down.
        const open = normalize(ray.add(up.mul(max(rise.negate(), 0).mul(2).add(0.02))));
        const sky = exposed(airTo(open).light).toVar();
        // The bed falls away from the shore, so its slope and depth tell how near the bank is and on which side.
        const steep = slope.length().max(0.02);
        const shore = depth.div(steep).add(4);
        const facing = smoothstep(-0.6, 0.5, dot(ray, slope).div(steep));
        const bank = shore.mul(shore).add(bankHeight ** 2).sqrt().reciprocal().mul(bankHeight).mul(facing).mul(wooded).mul(salt.oneMinus());
        const seen = mix(lakeBank.mul(sky.dot(vec3(1 / 3)).mul(1.3).add(0.01)), sky, skyOverBank(rise, bank, waves.variance));
        const fresnel = waterFresnel(cosine).toVar();
        colour.assign(inside.colour.mul(fresnel.oneMinus()));
        mirrored.assign(seen.mul(fresnel).mul(share));
        // The glint spreads as the slopes too fine to see do.
        roughness.assign(waves.variance.mul(2).add(0.000_1).pow(0.25).clamp(0.08, 0.6));
    });
    return { colour, mirrored, normal, roughness, share };
}
