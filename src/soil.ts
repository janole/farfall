import { float, If, int, mix, smoothstep, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat } from "three/webgpu";

// Close-up ground from scanned surfaces: turf, stony soil, gravel, rock and sand, all in one small
// texture array that holds only their slope, height and brightness. The colour stays the palette's,
// so any planet can wear them. Each is read at two sizes, which hides that it repeats, and
// the sizes grow with the distance, so there is as much to see from the air as on foot. The scans
// are CC0 1.0 from ambientCG, packed by tools/pack-soil.sh, and load after the start; until then
// the ground is as it is without them.

type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;

const size = 512;
/** The layers in the file's order, with the metres a scan covers close up and how strongly it leans the ground. */
const layers = [
    { name: "turf", span: 2, steep: 0.8 },
    { name: "soil", span: 2, steep: 1 },
    { name: "gravel", span: 1, steep: 0.8 },
    { name: "rock", span: 4, steep: 1.1 },
    { name: "sand", span: 2, steep: 0.9 },
] as const;
/** Each size of a scan against the one before; with the spans, every size divides detailPeriod up to the largest that is used. */
const larger = 8;
/** The metres a pixel covers up to which the smallest two sizes are read. */
const finest = 0.04;
/** How far a layer's height carries it over its neighbour's where they meet. */
const overlap = 0.7;
/** The metres a pixel covers from where the soil starts to go, and where it is gone. */
const reach = [12, 60] as const;

/** A layer's name. */
export type SoilLayer = typeof layers[number]["name"];
/** How much of a pixel's ground each layer has, in any scale. */
export type SoilShares = Record<SoilLayer, Float>;

/** A pixel of ground to cover. */
export interface SoilPixel {
    shares: SoilShares;
    /** How much of the ground may be covered, 0 to 1. */
    open: Float;
    /** The metres it covers, by its mean side. */
    mean: Float;
    /** Its place in the patch's detail coordinates, and how that changes to the next pixel across and down. */
    place: Vec3;
    across: Vec3;
    down: Vec3;
    /** Which way the ground faces. */
    normal: Vec3;
}

/** What the soil makes of a pixel: how much lighter or darker, its slope in the scene, and how much of it is covered. */
export interface Soil {
    light: Float;
    slope: Vec3;
    share: Float;
    /** How far it stands out of the ground around, about -0.5 to 0.5. */
    height: Float;
}

const map = new DataArrayTexture(new Uint8Array(size * size * 4 * layers.length), size, size, layers.length);
map.format = RGBAFormat;
map.colorSpace = NoColorSpace;
map.wrapS = map.wrapT = RepeatWrapping;
map.magFilter = LinearFilter;
map.minFilter = LinearMipmapLinearFilter;
map.generateMipmaps = true;
map.anisotropy = 4;
/** 0 until the scans are there, then 1. */
export const soilLoaded = uniform(0);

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
    soilLoaded.value = 1;
}

/** The soil on a pixel. */
export function soilOn({ shares, open, mean: covers, place, across, down, normal }: SoilPixel): Soil
{
    const share = smoothstep(reach[1], reach[0], covers).mul(open).mul(soilLoaded).toVar();
    const light = float(1).toVar();
    const slope = vec3(0).toVar();
    const height = float(0).toVar();
    If(share.greaterThan(0.004), () =>
    {
        // Laid on from the axis the ground faces most, so nothing is stretched far, not even a cliff.
        const facing = normal.abs().toVar();
        const facesX = facing.x.greaterThan(facing.y.max(facing.z)).toVar();
        const facesY = facing.y.greaterThanEqual(facing.z).toVar();
        const lay = (v: Vec3): Vec2 => facesX.select(v.yz, facesY.select(v.xz, v.xy));
        const [at, right, below] = [lay(place).toVar(), lay(across).toVar(), lay(down).toVar()];
        // The scans grow with the distance: always two sizes, the smaller one going as the next larger comes.
        const step = covers.div(finest).log2().div(Math.log2(larger)).add(0.5).max(0.5).toVar();
        const size0 = step.floor().toVar();
        const between = step.sub(size0).toVar();
        const [small, big] = [between.oneMinus().mul(2).min(1).toVar(), between.mul(2).min(1).toVar()];
        const scale = float(larger).pow(size0).toVar();
        // Every other size is turned by a quarter, so their grain doesn't line up.
        const turned = size0.mod(2).greaterThan(0.5).toVar();
        const turn = (v: Vec2, over: boolean): Vec2 => (over ? turned.select(v, v.yx) : turned.select(v.yx, v));
        const sum = vec4(0).toVar();
        const total = float(0).toVar();
        layers.forEach(({ name, span, steep }, layer) =>
        {
            const part = shares[name].toVar();
            If(part.greaterThan(0.02), () =>
            {
                const read = (over: boolean): Node<"vec4"> =>
                {
                    const metres = scale.mul(over ? span * larger : span);
                    const texel = texture(map, turn(at, over).div(metres)).depth(int(layer)).grad(turn(right, over).div(metres), turn(below, over).div(metres)).toVar();
                    // Pictures lie with y down, and a normal leans away from where the ground rises.
                    return vec4(turn(vec2(texel.x, texel.y.oneMinus()).sub(0.5), over), texel.z.sub(0.5), texel.w.mul(texel.w).mul(4).sub(1)).mul(over ? big : small);
                };
                const [near, far] = [read(false).toVar(), read(true).toVar()];
                const weight = part.mul(near.z.mul(0.6).add(far.z.mul(0.4)).mul(overlap * 4).exp()).pow(2).toVar();
                const lean = near.xy.add(far.xy.mul(0.8)).mul(-2 * steep);
                const bright = near.w.add(1).mul(far.w.mul(0.7).add(1));
                sum.addAssign(vec4(lean, bright, near.z.add(far.z)).mul(weight));
                total.addAssign(weight);
            });
        });
        const mean = sum.div(total.max(1e-5)).toVar();
        const found = total.greaterThan(1e-5).select(share, 0);
        light.assign(mix(float(1), mean.z, found));
        height.assign(mean.w.mul(found));
        const lean = mean.xy.mul(found).toVar();
        slope.assign(facesX.select(vec3(0, lean), facesY.select(vec3(lean.x, 0, lean.y), vec3(lean, 0))));
    });
    return { light, slope, share, height };
}
