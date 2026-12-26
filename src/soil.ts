import { Break, float, floor, fract, If, int, Loop, max, min, smoothstep, texture, uniform, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat } from "three/webgpu";

import { detailPeriod } from "./terrain.ts";

// Close-up ground from scanned surfaces, such as turf, gravel, rock and mud, all in one small
// texture array that holds only their slope, height and brightness. The colour stays the palette's,
// so any planet can wear them, and boulders too. Each is read at two sizes, which hides that it
// repeats, and the sizes grow with the distance, so there is as much to see from the air as on foot.
// Only the three that take most of a pixel are read, however many there are. The scans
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
    { name: "ripples", span: 4, steep: 0.8 },
    { name: "mud", span: 2, steep: 0.8 },
    { name: "cracked", span: 4, steep: 1 },
    { name: "scree", span: 4, steep: 1 },
    { name: "litter", span: 2, steep: 1 },
] as const;
/** Each size of a scan against the one before; like the spans a power of two, so every size divides detailPeriod, which none may exceed, and patches meet without a seam. */
const larger = 8;
/** The metres a pixel covers up to which the smallest two sizes are read. */
const finest = 0.04;
/** How much more the ground faces one axis than the next from where on the scans are laid on from that one alone. */
const seam = 0.06;
/** How far a layer's height carries it over its neighbour's where they meet. */
const overlap = 0.7;
/** The metres a pixel covers from where the soil starts to go, and where it is gone. */
const reach = [12, 60] as const;

/** A layer's name. */
export type SoilLayer = typeof layers[number]["name"];
/** How much of a pixel's ground each layer has, 0 to 1; those left out have none. */
export type SoilShares = Partial<Record<SoilLayer, Float>>;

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
map.anisotropy = 2;
/** How long the ground takes to put them on, in milliseconds. */
const fadeIn = 1000;
/** 0 until the scans are there, then up to 1. */
export const soilLoaded = uniform(0);

/** Fetches the scans; the ground wears them once they are in. */
export async function loadSoil(): Promise<void>
{
    const answer = await fetch("./soil.webp");
    if (!answer.ok) {throw new Error(`The soil's scans did not load: ${answer.statusText}`);}
    const picture = await createImageBitmap(await answer.blob(), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
    const pen = new OffscreenCanvas(size * 4, size).getContext("2d", { willReadFrequently: true });
    if (!pen) {return;}
    const texels = map.image.data as Uint8Array;
    for (let layer = 0; layer < layers.length; layer++)
    {
        pen.drawImage(picture, 0, -layer * size);
        const planes = pen.getImageData(0, 0, size * 4, size).data;
        const from = layer * size * size * 4;
        for (let i = 0; i < size * size; i++)
        {
            for (let plane = 0; plane < 4; plane++) {texels[from + i * 4 + plane] = planes[(Math.floor(i / size) * 4 * size + plane * size + i % size) * 4] ?? 0;}
        }
        // A layer a frame, so none of them is late for it.
        map.addLayerUpdate(layer);
        map.needsUpdate = true;
        await new Promise(requestAnimationFrame);
    }
    picture.close();
    const start = performance.now();
    while (soilLoaded.value < 1)
    {
        await new Promise(requestAnimationFrame);
        soilLoaded.value = Math.min(1, (performance.now() - start) / fadeIn);
    }
}

/** Steps a share is counted in where it is packed with its layer's number. */
const shareSteps = 4096;
/** More than there are layers, a power of two. */
const layerSteps = 16;

// The four largest shares, largest first, each as a whole number of steps with its layer's number as the fraction.
function largest(shares: SoilShares): Node<"vec4">
{
    const found = vec4(0).toVar();
    layers.forEach(({ name }, layer) =>
    {
        const share = shares[name];
        if (!share) {return;}
        const left = floor(share.clamp(0, 1).mul(shareSteps)).add(layer / layerSteps).toVar();
        for (const place of [found.x, found.y, found.z, found.w])
        {
            const less = min(place, left).toVar();
            place.assign(max(place, left));
            left.assign(less);
        }
    });
    return found;
}

// What a layer has of its own, by its number in the shader.
function ofLayer(layer: Node<"int">, of: (layer: typeof layers[number]) => number): Float
{
    const usual = of(layers[0]);
    return layers.reduce<Float>((value, own, n) => (of(own) === usual ? value : layer.equal(int(n)).select(float(of(own)), value)), float(usual)).toVar();
}

/** The soil on a pixel. */
export function soilOn({ shares, open, mean: covers, place, across, down, normal }: SoilPixel): Soil
{
    const share = smoothstep(reach[1], reach[0], covers).mul(open).mul(soilLoaded).toVar();
    const light = float(1).toVar();
    const slope = vec3(0).toVar();
    const height = float(0).toVar();
    const covered = float(0).toVar();
    If(share.greaterThan(0.004), () =>
    {
        // The scans grow with the distance: always two sizes, the smaller one going as the next larger comes.
        const step = covers.div(finest).log2().div(Math.log2(larger)).add(0.5).max(0.5).toVar();
        const size0 = step.floor().toVar();
        const between = step.sub(size0).toVar();
        const [small, big] = [between.oneMinus().mul(2).min(1).toVar(), between.mul(2).min(1).toVar()];
        const scale = float(larger).pow(size0).toVar();
        // Every other size is turned by a quarter, so their grain doesn't line up.
        const turned = size0.mod(2).greaterThan(0.5).toVar();
        const turn = (v: Vec2, over: boolean): Vec2 => (over ? turned.select(v, v.yx) : turned.select(v.yx, v));
        // Laid on from the axis the ground faces most, so nothing is stretched far, not even a cliff,
        // and where it faces two about as much, from both.
        const facing = normal.abs().toVar();
        const most = facing.x.greaterThan(facing.y.max(facing.z)).select(int(0), facing.y.greaterThanEqual(facing.z).select(int(1), int(2))).toVar();
        const next = most.equal(int(0)).select(facing.y.greaterThanEqual(facing.z).select(int(1), int(2)), most.equal(int(1)).select(facing.x.greaterThanEqual(facing.z).select(int(0), int(2)), facing.x.greaterThanEqual(facing.y).select(int(0), int(1)))).toVar();
        // By how much it leads the next: twice the largest and the smallest, less all three.
        const lead = facing.x.max(facing.y).max(facing.z).mul(2).add(facing.x.min(facing.y).min(facing.z)).sub(facing.x).sub(facing.y).sub(facing.z);
        const mostly = smoothstep(0, seam, lead).mul(0.5).add(0.5).toVar();
        const all = vec2(0).toVar();
        const ranked = largest(shares);
        Loop({ start: int(0), end: mostly.lessThan(1).select(int(2), int(1)), type: "int", condition: "<" }, ({ i }) =>
        {
            const first = int(i).equal(int(0)).toVar();
            const axis = first.select(most, next).toVar();
            const [facesX, facesY] = [axis.equal(int(0)).toVar(), axis.equal(int(1)).toVar()];
            const lay = (v: Vec3): Vec2 => facesX.select(v.yz, facesY.select(v.xz, v.xy));
            const [at, right, below] = [lay(place).toVar(), lay(across).toVar(), lay(down).toVar()];
            const sum = vec4(0).toVar();
            const total = float(0).toVar();
            Loop({ start: int(0), end: int(3), type: "int", condition: "<" }, ({ i: rank }) =>
            {
                const nth = int(rank).toVar();
                const packed = nth.equal(int(0)).select(ranked.x, nth.equal(int(1)).select(ranked.y, ranked.z)).toVar();
                // Less the fourth's share, so none comes or goes with a jump.
                const [own, leading, least] = [floor(packed), floor(ranked.x), floor(ranked.w).sub(shareSteps / 1000)];
                const part = own.sub(least).div(leading.sub(least)).toVar();
                If(part.lessThan(0.02), () => { Break(); });
                const layer = int(fract(packed).mul(layerSteps).add(0.5)).toVar();
                const [span, steep] = [ofLayer(layer, l => l.span), ofLayer(layer, l => l.steep)];
                const read = (over: boolean): Node<"vec4"> =>
                {
                    const metres = scale.mul(over ? span.mul(larger) : span).min(detailPeriod);
                    const texel = texture(map, turn(at, over).div(metres)).depth(layer).grad(turn(right, over).div(metres), turn(below, over).div(metres)).toVar();
                    // Pictures lie with y down, and a normal leans away from where the ground rises.
                    return vec4(turn(vec2(texel.x, texel.y.oneMinus()).sub(0.5), over), texel.z.sub(0.5), texel.w.mul(texel.w).mul(4).sub(1)).mul(over ? big : small);
                };
                const [near, far] = [read(false).toVar(), read(true).toVar()];
                const weight = part.mul(near.z.mul(0.6).add(far.z.mul(0.4)).mul(overlap * 4).exp()).pow(2).toVar();
                const lean = near.xy.add(far.xy.mul(0.8)).mul(steep.mul(-2));
                const bright = near.w.add(1).mul(far.w.mul(0.7).add(1));
                sum.addAssign(vec4(lean, bright, near.z.add(far.z)).mul(weight));
                total.addAssign(weight);
            });
            const laid = total.greaterThan(1e-5).select(share, 0).mul(first.select(mostly, mostly.oneMinus())).toVar();
            const mean = sum.div(total.max(1e-5)).mul(laid).toVar();
            all.addAssign(mean.zw);
            covered.addAssign(laid);
            slope.addAssign(facesX.select(vec3(0, mean.xy), facesY.select(vec3(mean.x, 0, mean.y), vec3(mean.xy, 0))));
        });
        light.assign(all.x.add(covered.oneMinus()));
        height.assign(all.y);
    });
    return { light, slope, share, height };
}
