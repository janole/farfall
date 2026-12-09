import { attribute, cameraViewMatrix, clamp, Discard, dot, float, floor, Fn, fract, fwidth, mix, mod, normalWorld, positionView, screenCoordinate, smoothstep, uniform, vec3, vec4, vertexColor } from "three/tsl";
import type { Node } from "three/webgpu";
import type { Object3D } from "three/webgpu";
import { Color, MeshStandardNodeMaterial } from "three/webgpu";

import { color } from "./palette.ts";
import { detailPeriod } from "./terrain.ts";

// The planets' ground material, in TSL. The worker bakes the broad look into vertex colours; this
// adds what a vertex can't hold. Value noise in the patch's detail coordinates, octaves from a
// kilometre down to a quarter of a metre, varies the colour and, below 64 m, bends the normal per
// pixel, so the ground keeps texture below one quad. Each octave fades out as its cells shrink towards a pixel, so far
// ground is calm and nothing shimmers. Where the worker marks open water the surface turns smooth
// and glossy, with small waves instead of rock, a sun glint that widens to a broad sheen from
// orbit, where the waves are too small to see, and the sky reflected at grazing angles; the
// shoreline is soft where the depth crosses zero, with a thin line of foam.
//
// The detail coordinates are the patch-relative positions plus the patch origin wrapped to
// detailPeriod metres (see buildPatch), so they stay small for 32-bit floats. The noise lattice
// repeats on the same period, so two patches meet without a seam.

type Float = Node<"float">;
type Vec3 = Node<"vec3">;

/** Cell sizes of the detail octaves in metres, from broad colour patches to grain; each divides detailPeriod. */
const cells = [1024, 256, 64, 16, 4, 1, 0.25];
/** Bump height per octave as a share of its cell, on land and on water: gentle broad swells, rougher fine detail. */
const landBump = [0, 0, 0.02, 0.03, 0.05, 0.07, 0.09];
const waveBump = [0, 0, 0, 0, 0.025, 0.025, 0.025];
/** Colour variation per octave, as a share of the vertex colour. */
const tintPerOctave = [0.12, 0.12, 0.14, 0.1, 0.07, 0.05, 0.04];
/** The finest octaves fold into grain rather than smooth blobs. */
const grainFrom = 5;
/** The octave whose cells hold foam along the shore. */
const foamOctave = 4;

// A hash of a lattice point to [0, 1) without sines, which lose precision on some GPUs.
function hash(p: Vec3): Float
{
    const r = fract(p.mul(0.1031));
    const q = r.add(dot(r, r.zyx.add(31.32)));
    return fract(q.x.add(q.y).mul(q.z));
}

// Value noise in about [-1, 1] and its gradient, on a lattice that repeats every `period` cells.
function valueNoise(p: Vec3, period: number): { value: Float; slope: Vec3 }
{
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(f).mul(f.mul(f.mul(6).sub(15)).add(10));
    const du = f.mul(f).mul(f.sub(1)).mul(f.sub(1)).mul(30);
    const corner = (x: number, y: number, z: number): Float => hash(mod(i.add(vec3(x, y, z)), period));
    const [a, b, c, d, e, g, h, k] = [corner(0, 0, 0), corner(1, 0, 0), corner(0, 1, 0), corner(1, 1, 0), corner(0, 0, 1), corner(1, 0, 1), corner(0, 1, 1), corner(1, 1, 1)];
    const k1 = b.sub(a), k2 = c.sub(a), k3 = e.sub(a);
    const k4 = a.sub(b).sub(c).add(d), k5 = a.sub(c).sub(e).add(h), k6 = a.sub(b).sub(e).add(g);
    const k7 = a.negate().add(b).add(c).sub(d).add(e).sub(g).sub(h).add(k);
    const value = a.add(k1.mul(u.x)).add(k2.mul(u.y)).add(k3.mul(u.z)).add(k4.mul(u.x).mul(u.y)).add(k5.mul(u.y).mul(u.z)).add(k6.mul(u.z).mul(u.x)).add(k7.mul(u.x).mul(u.y).mul(u.z));
    const slope = du.mul(vec3(
        k1.add(k4.mul(u.y)).add(k6.mul(u.z)).add(k7.mul(u.y).mul(u.z)),
        k2.add(k5.mul(u.z)).add(k4.mul(u.x)).add(k7.mul(u.z).mul(u.x)),
        k3.add(k6.mul(u.x)).add(k5.mul(u.y)).add(k7.mul(u.x).mul(u.y)),
    ));
    return { value: value.mul(2).sub(1), slope: slope.mul(2) };
}

const detail = attribute<"vec3">("detail", "vec3");
const water = attribute<"float">("water", "float");

/** The ground a pixel covers, in metres. */
const footprint = fwidth(detail).length().max(1e-4);
/** 1 on open water, 0 on land and ice, soft across the shoreline. */
const sea = smoothstep(0, 1.5, water);
const octaves = cells.map((cell, o) =>
{
    const { value, slope } = valueNoise(detail.div(cell), detailPeriod / cell);
    const shown = smoothstep(2, 8, float(cell).div(footprint));
    // A noise of cell size c and height a·c has a times its lattice gradient as its slope.
    const bump = slope.mul(shown.mul(mix(float(landBump[o] ?? 0), float(waveBump[o] ?? 0), sea)));
    const grain = o >= grainFrom ? value.abs().mul(2).sub(1) : value;
    return { value, shown, bump, tint: grain.mul(shown.mul(tintPerOctave[o] ?? 0)) };
});
const bump = octaves.reduce<Vec3>((sum, octave) => sum.add(octave.bump), vec3(0));
const tint = octaves.reduce<Float>((sum, octave) => sum.add(octave.tint), float(0));
const bent = normalWorld.sub(bump.sub(normalWorld.mul(dot(bump, normalWorld)))).normalize();
const normal = cameraViewMatrix.mul(vec4(bent, 0)).xyz.normalize();

// Broad patches shift the hue a little, warmer or cooler, as well as the brightness.
const broad = octaves[0] ?? { value: float(0), shown: float(0) };
const hue = broad.value.mul(broad.shown).mul(0.06);
const land = vertexColor().rgb.mul(clamp(tint.mul(float(1).sub(sea.mul(0.85))).add(1), 0.75, 1.25)).mul(vec3(hue.add(1), 1, float(1).sub(hue)));
// Water reflects the sky more the flatter it is seen, and foams in a thin broken line at the shore.
const fresnel = float(1).sub(dot(normal, positionView.negate().normalize()).max(0)).pow(5);
const foamCells = octaves[foamOctave] ?? { value: float(0), shown: float(0) };
const foam = smoothstep(0.02, 0.25, water).mul(float(1).sub(smoothstep(0.35, 0.8, water.add(foamCells.value.mul(0.4))))).mul(foamCells.shown);
const wet = mix(land, uniform(new Color(color("seaSky"))), fresnel.mul(0.6).mul(sea));

/** The planets' ground: vertex colours from the worker, detail and water from the noise. */
export const groundMaterial = new MeshStandardNodeMaterial({ metalness: 0 });
groundMaterial.colorNode = mix(wet, uniform(new Color(color("foam"))), foam.mul(0.8));
groundMaterial.normalNode = normal;
// Waves too small to see still spread the glint: rougher water the larger a pixel's footprint.
groundMaterial.roughnessNode = mix(float(0.95), mix(float(0.07), float(0.38), smoothstep(0.5, 2000, footprint)), sea);

/** A patch's share of its pixels during a cross-fade, read by fadingGroundMaterial; see patchFade. */
interface Fading {
    fade?: number;
}

// The patch being drawn's fade, from its userData; set per object, so one material serves every fading patch.
const fade = uniform(1).onObjectUpdate(({ object }) => (object?.userData as Fading | undefined)?.fade ?? 1);
/** A fixed per-pixel threshold in [0, 1), spread evenly over the screen, so a cross-fade dissolves rather than wipes. */
const threshold = fract(fract(screenCoordinate.x.mul(0.067_11).add(screenCoordinate.y.mul(0.005_84))).mul(52.98));

/**
 * The ground for a patch in a cross-fade: a share of its pixels drawn by a fixed threshold per
 * pixel. A patch fading in (fade p from 0 to 1) keeps the pixels below p; the one it replaces
 * (fade -1 - p) keeps the rest, so each pixel shows exactly one of them and none shows through.
 * Kept apart from groundMaterial, whose pixels would otherwise lose early depth testing.
 */
export const fadingGroundMaterial = groundMaterial.clone();
const groundColour = groundMaterial.colorNode;
fadingGroundMaterial.colorNode = Fn(() =>
{
    const incoming = fade.greaterThanEqual(0);
    Discard(incoming.select(threshold.greaterThanEqual(fade), threshold.lessThan(fade.negate().sub(1))));
    return groundColour;
})();

/** Sets a patch mesh's share in a cross-fade: incoming with progress p, or outgoing as it is replaced by something at progress p. */
export function patchFade(object: Object3D, progress: number, incoming: boolean): void
{
    (object.userData as Fading).fade = incoming ? progress : -1 - progress;
}
