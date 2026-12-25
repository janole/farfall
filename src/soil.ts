import { float, If, int, mix, smoothstep, texture, uniform, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat } from "three/webgpu";

// Close-up ground from scanned surfaces: turf, stony soil, gravel, rock and sand, all in one small
// texture array that holds only their slope, height and brightness. The colour stays the palette's,
// so any planet can wear them. Each is read at two sizes, which hides that it repeats and gives
// shape from a hand's breadth to several metres. The scans are CC0 1.0 from ambientCG, packed by
// tools/pack-soil.sh, and load after the start; until then the ground is as it is without them.

type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;

const size = 512;
/** The layers in the file's order, with the metres a scan covers and how strongly it leans the ground. */
const layers = [
    { name: "turf", span: 1.9, steep: 0.8 },
    { name: "soil", span: 2.3, steep: 1 },
    { name: "gravel", span: 1.3, steep: 0.8 },
    { name: "rock", span: 5.3, steep: 1.1 },
    { name: "sand", span: 2.9, steep: 0.9 },
] as const;
/** The larger reading's size against the smaller one's: no whole number, so the two never line up. */
const larger = 6.37;
/** How far a layer's height carries it over its neighbour's where they meet. */
const overlap = 0.7;
/** From this slope on, in metres per metre, the ground wears its soil from the side. */
const upright = 1.1;
/** The metres a pixel covers from where the soil starts to go, and where it is gone. */
const reach = [0.25, 1.2] as const;

/** A layer's name. */
export type SoilLayer = typeof layers[number]["name"];
/** How much of a pixel's ground each layer has, in any scale. */
export type SoilShares = Record<SoilLayer, Float>;

/** A pixel of ground to cover. */
export interface SoilPixel {
    shares: SoilShares;
    /** How much of the ground may be covered, 0 to 1. */
    open: Float;
    /** The metres it covers along its longer side. */
    footprint: Float;
    /** Its place in a still frame whose third axis points up, and how that changes to the next pixel across and down. */
    place: Vec3;
    across: Vec3;
    down: Vec3;
    /** How the ground under it rises along that frame's first two axes, in metres per metre. */
    slope: Vec2;
}

/** What the soil makes of a pixel: how much lighter or darker, its slope in the frame, and how much of it is covered. */
export interface Soil {
    light: Float;
    slope: Vec3;
    share: Float;
}

const map = new DataArrayTexture(new Uint8Array(size * size * 4 * layers.length), size, size, layers.length);
map.format = RGBAFormat;
map.colorSpace = NoColorSpace;
map.wrapS = map.wrapT = RepeatWrapping;
map.magFilter = LinearFilter;
map.minFilter = LinearMipmapLinearFilter;
map.generateMipmaps = true;
map.anisotropy = 4;
/** 0 until the scans are there. */
const loaded = uniform(0);

/** Fetches the scans; the ground wears them once they are in. */
export async function loadSoil(): Promise<void>
{
    const answer = await fetch("./soil.webp");
    if (!answer.ok) {throw new Error(`The soil's scans did not load: ${answer.statusText}`);}
    const picture = await createImageBitmap(await answer.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const pen = new OffscreenCanvas(size, size * 4).getContext("2d", { willReadFrequently: true });
    if (!pen) {return;}
    const texels = map.image.data as Uint8Array;
    for (let layer = 0; layer < layers.length; layer++)
    {
        pen.drawImage(picture, 0, -layer * size * 4);
        const planes = pen.getImageData(0, 0, size, size * 4).data;
        const from = layer * size * size * 4;
        for (let i = 0; i < size * size; i++)
        {
            for (let plane = 0; plane < 4; plane++) {texels[from + i * 4 + plane] = planes[(plane * size * size + i) * 4] ?? 0;}
        }
        // A layer a frame, so none of them is late for it.
        await new Promise(requestAnimationFrame);
    }
    picture.close();
    map.needsUpdate = true;
    loaded.value = 1;
}

/** The soil on a pixel. */
export function soilOn({ shares, open, footprint, place, across, down, slope: rise }: SoilPixel): Soil
{
    const share = smoothstep(reach[1], reach[0], footprint).mul(open).mul(loaded).toVar();
    const light = float(1).toVar();
    const slope = vec3(0).toVar();
    If(share.greaterThan(0.004), () =>
    {
        // The scans lie on the ground, and on steep ground against it from the side it faces.
        const [alongX, alongY] = [rise.x.abs().toVar(), rise.y.abs().toVar()];
        const steepest = alongX.max(alongY).greaterThan(upright).toVar();
        const facesX = steepest.and(alongX.greaterThan(alongY)).toVar();
        const lay = (v: Vec3): Vec2 => facesX.select(v.yz, steepest.select(v.xz, v.xy));
        const [at, right, below] = [lay(place).toVar(), lay(across).toVar(), lay(down).toVar()];
        const sum = vec3(0).toVar();
        const total = float(0).toVar();
        layers.forEach(({ name, span, steep }, layer) =>
        {
            const part = shares[name].toVar();
            If(part.greaterThan(0.02), () =>
            {
                const near = texture(map, at.div(span)).depth(int(layer)).grad(right.div(span), below.div(span)).toVar();
                // Turned by a quarter, so its grain doesn't run along the smaller one's.
                const wide = span * larger;
                const far = texture(map, at.yx.div(wide)).depth(int(layer)).grad(right.yx.div(wide), below.yx.div(wide)).toVar();
                const height = mix(near.z, far.z, 0.4);
                const weight = part.mul(height.sub(0.5).mul(overlap * 4).exp()).pow(2).toVar();
                // Pictures lie with y down, and a normal leans away from where the ground rises.
                const lean = vec2(near.x, near.y.oneMinus()).sub(0.5).add(vec2(far.y.oneMinus(), far.x).sub(0.5).mul(0.8)).mul(-2 * steep);
                const bright = near.w.mul(near.w).mul(4).mul(far.w.mul(far.w).mul(4).mul(0.6).add(0.4));
                sum.addAssign(vec3(lean, bright).mul(weight));
                total.addAssign(weight);
            });
        });
        const mean = sum.div(total.max(1e-5)).toVar();
        const found = total.greaterThan(1e-5).select(share, 0);
        light.assign(mix(float(1), mean.z, found));
        const lean = mean.xy.mul(found).toVar();
        slope.assign(facesX.select(vec3(0, lean), steepest.select(vec3(lean.x, 0, lean.y), vec3(lean, 0))));
    });
    return { light, slope, share };
}
