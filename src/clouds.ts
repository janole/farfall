import { abs, Break, exp, float, If, Loop, max, min, mix, renderGroup, smoothstep, sqrt, texture3DLevel, uniform, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color, Data3DTexture, LinearFilter, RepeatWrapping, Vector2, Vector3 } from "three/webgpu";

import { clock } from "./clock.ts";
import { color } from "./palette.ts";
import { camera, canvas } from "./renderer.ts";
import { home } from "./system.ts";

// The home planet's clouds: a layer from 2.5 to 4.5 km up, shaded in TSL from noise. They have
// no mesh of their own: a screen pass (src/cloud-pass.ts) marches a view ray through the layer up
// to whatever the scene has there, so mountains rise through them and flying into one fades the
// view. The march takes short steps near the camera and longer ones further off, each frame shifted
// by the jitter it is given; beyond 25 km two looks low in the layer stand for it.
//
// From orbit the noise reads as weather: broad octaves stretched east-west, sheared into bands by
// latitude and swirled by a twice-warped warp, wetter at the equator and in the storm belts,
// clearer in the subtropics, with whole regions clear or stormy. A cloud's top rises with its
// cover, and the depth of cloud between a point and the sun, read off that top, shades it: dark
// bases under thick tops, bright wisps. The light is the sunlight the air lets through, tinted
// gold and pink as the sun nears the horizon. The ground under a cloud gets its shadow from one
// lookup of the same noise along the sun.
//
// The noise is a small tileable 3D texture baked here, four independent channels of smooth value
// noise, read in octaves; an octave is skipped once its cells shrink towards a pixel, so far clouds
// don't shimmer. Like the sky, the maths runs in units of the planet's radius.

type Vec3 = Node<"vec3">;
type Float = Node<"float">;

const radius = home.radius;
// The layer's bottom and top, 2.5 and 4.5 km above the radius, in radii.
const base = 1 + 2500 / radius;
const top = 1 + 4500 / radius;
const middle = (base + top) / 2;
/** How much light a full cloud stops per metre; about 80 m of sight inside one. */
const extinction = 0.012 * radius;
/** Wind speed in m/s; the finer octaves blow a little differently, so clouds change shape as they move. */
const wind = 14;

// --- The noise texture ---------------------------------------------------------------------

/** Voxels along each side of the noise texture; the lattice repeats every side. */
const side = 64;
/** Lattice cells along a side, for the broad and the fine baked octave. */
const lattice = [8, 16] as const;

// A small seeded generator, so the clouds are the same on every load.
function random(seed: number): () => number
{
    let state = seed;
    return () =>
    {
        state = (state + 0x6d_2b_79_f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
}

// One channel: two octaves of value noise, quintic between lattice points, tiling on the side.
function bakeChannel(next: () => number, out: Uint8Array, channel: number): void
{
    const grids = lattice.map(cells => Float32Array.from({ length: cells ** 3 }, next));
    const fade = (t: number): number => t * t * t * (t * (t * 6 - 15) + 10);
    for (let z = 0; z < side; z++)
    {
        for (let y = 0; y < side; y++)
        {
            for (let x = 0; x < side; x++)
            {
                let sum = 0;
                for (const [o, cells] of lattice.entries())
                {
                    const grid = grids[o] ?? new Float32Array(1);
                    const step = side / cells;
                    const [ix, iy, iz] = [Math.floor(x / step), Math.floor(y / step), Math.floor(z / step)];
                    const [u, v, w] = [fade(x / step - ix), fade(y / step - iy), fade(z / step - iz)];
                    const at = (dx: number, dy: number, dz: number): number =>
                        grid[(ix + dx) % cells + ((iy + dy) % cells) * cells + ((iz + dz) % cells) * cells * cells] ?? 0;
                    const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
                    const value = lerp(
                        lerp(lerp(at(0, 0, 0), at(1, 0, 0), u), lerp(at(0, 1, 0), at(1, 1, 0), u), v),
                        lerp(lerp(at(0, 0, 1), at(1, 0, 1), u), lerp(at(0, 1, 1), at(1, 1, 1), u), v),
                        w,
                    );
                    sum += value * (o === 0 ? 0.65 : 0.35);
                }
                out[(x + y * side + z * side * side) * 4 + channel] = Math.round(sum * 255);
            }
        }
    }
}

const voxels = new Uint8Array(side ** 3 * 4);
const next = random(48_271);
for (let channel = 0; channel < 4; channel++) {bakeChannel(next, voxels, channel);}
const noiseTexture = new Data3DTexture(voxels, side, side, side);
noiseTexture.magFilter = LinearFilter;
noiseTexture.minFilter = LinearFilter;
noiseTexture.wrapS = noiseTexture.wrapT = noiseTexture.wrapR = RepeatWrapping;
noiseTexture.unpackAlignment = 1;
noiseTexture.needsUpdate = true;

// --- Uniforms ------------------------------------------------------------------------------

/** How far the wind has blown, in planet radii. */
const blown = uniform(0).setGroup(renderGroup);
/** One pixel's angle at the middle of the screen, in radians, for skipping octaves finer than a pixel. */
const pixelAngle = uniform(0.001).setGroup(renderGroup);
/** The camera's squared distance from the centre minus the squared radius of the layer's bottom and top. */
const eyeOffsets = uniform(new Vector2()).setGroup(renderGroup);
const cloudColour = uniform(new Color(color("cloud")));
const shadeColour = uniform(new Color(color("cloudShade")));
const sunsetColour = uniform(new Color(color("cloudSunset")));
const goldColour = uniform(new Color(color("cloudGold")));
const axis = uniform(new Vector3(...home.terrain.axis));

// --- Density --------------------------------------------------------------------------------

/** Octaves of the coverage: frequency in texture repeats per radius, weight, and whether it folds into filaments. */
const octaves = [
    { frequency: 0.8, weight: 0.55, ridged: false },
    { frequency: 2.3, weight: 0.22, ridged: false },
    { frequency: 6.5, weight: 0.18, ridged: true },
    { frequency: 19, weight: 0.1, ridged: false },
    { frequency: 55, weight: 0.06, ridged: false },
    { frequency: 160, weight: 0.045, ridged: false },
    { frequency: 470, weight: 0.03, ridged: false },
];

function sample(point: Vec3, frequency: number): Node<"vec4">
{
    // An explicit level, so the lookup is allowed inside loops and branches on WebGPU.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- three/webgpu's Data3DTexture is three's.
    return texture3DLevel(noiseTexture, point.mul(frequency), float(0));
}

/**
 * How wet the region round a point is: wet at the equator and in the storm belts, dry in the
 * subtropics, and a very broad noise, so whole regions are clear or stormy. It changes slowly, so
 * it is worked out once per ray.
 */
function regional(point: Vec3): Float
{
    const lat = abs(point.normalize().dot(axis));
    // Squared by multiplying: pow of a negative base is undefined in GLSL.
    const belt = (centre: number, width: number): Float =>
    {
        const off = lat.sub(centre).div(width);
        return exp(off.mul(off).negate());
    };
    const climate = belt(0, 0.14).mul(0.1).sub(belt(0.4, 0.13).mul(0.13)).add(belt(0.78, 0.14).mul(0.06));
    const broad = sample(point.add(vec3(blown.mul(0.5), 0, 0)), 0.3).y.sub(0.5).mul(0.3);
    return climate.add(broad).sub(0.03);
}

/**
 * How cloudy a point is, about -0.5 to 0.5, positive inside a cloud, on top of the regional bias;
 * octaves finer than a few footprints (radii) are skipped.
 */
function coverage(point: Vec3, footprint: Float, bias: Float, finest = octaves.length): Float
{
    // The broad octaves are stretched east-west and sheared into bands by latitude, then swirled
    // by a warp of the same noise that is itself warped: commas and hooks rather than round blobs.
    const along = point.dot(axis);
    const stretched = point.add(axis.mul(along.mul(1.5)));
    const angle = along.div(point.length()).mul(9).sin().mul(0.35);
    const [c, s] = [angle.cos(), angle.sin()];
    const banded = stretched.mul(c).add(axis.cross(stretched).mul(s)).add(axis.mul(along.mul(2.5).mul(float(1).sub(c))));
    const drift = vec3(blown, blown.mul(0.2), blown.mul(-0.6));
    const moving = banded.add(drift);
    const first = sample(moving.mul(0.5).add(0.37), 0.9).gba.sub(0.5);
    const warp = sample(moving.add(first.mul(0.45)).mul(0.5).add(0.71), 0.9).gba.sub(0.5).mul(0.45);
    const weather = moving.add(warp);
    const plain = point.add(drift).add(warp);
    const sum = float(bias).toVar();
    for (const [o, { frequency, weight, ridged }] of octaves.slice(0, finest).entries())
    {
        // Finer octaves get their own drift and an axis shuffle, so they don't line up.
        const at = o < 2 ? weather : plain.add(vec3(blown.mul(0.7 * o), 0, blown.mul(0.4))).zxy;
        const add = (shown: Float): void =>
        {
            const n = sample(at, frequency).x;
            const value = ridged ? float(0.15).sub(abs(n.sub(0.5))) : n.sub(0.5);
            sum.addAssign(value.mul(weight * 2).mul(shown));
        };
        if (o < 2) {add(float(1));}
        else
        {
            const shown = smoothstep(2, 6, footprint.reciprocal().mul(1 / (16 * frequency)));
            If(shown.greaterThan(0), () =>
            {
                add(shown);
            });
        }
    }
    return sum;
}

/** How high a cloud's top reaches with this cover, in the layer's heights: tops rise where the cover is thick. */
function topAt(cover: Float): Float
{
    return sqrt(max(cover, 0).div(0.2));
}

/** A cloud's density from its cover and height in the layer; its edge softens with a pixel's footprint, so far clouds trail veils. */
function density(cover: Float, height: Float, footprint: Float): Float
{
    const edge = mix(float(0.07), float(0.25), smoothstep(0.0003, 0.004, footprint));
    return smoothstep(0, edge, cover.sub(height.mul(height).mul(0.2))).mul(smoothstep(0, 0.08, height));
}

function heightIn(point: Vec3): Float
{
    return point.length().sub(base).div(top - base).clamp(0, 1);
}

// --- What the sky calls ----------------------------------------------------------------------

/** The clouds along a view ray from the camera, up to tMax (radii). */
export interface CloudSight {
    /** The clouds' light as seen up close, before the air in front; premultiplied by alpha. */
    light: Vec3;
    alpha: Float;
    /** How far the clouds are, on average weighted by what is seen of them, in radii. */
    depth: Float;
    /** For debug views (with `count`): the looks taken at the layer, and the share of alpha the far looks gave. */
    steps?: Float;
    farAlpha?: Float;
}

/**
 * What a debug view changes in the march: whether the first step is dithered, whether the light
 * takes the clouds' colour, and whether looks and the far looks' alpha are counted. Off, the march
 * is exactly the normal one, so a debug view costs nothing until it is shown.
 */
export interface CloudProbe {
    dither: boolean;
    albedo: boolean;
    count: boolean;
}

/** A cloud debug view: off, alpha, march steps, lighting alone, sky against ground, no dither, the near march against the far looks, or the history's weight. */
export type CloudDebug = "off" | "alpha" | "steps" | "lighting" | "skyground" | "nodither" | "handover" | "history";

/** How a debug view marches the clouds; a later view (which look a pixel uses) adds its own. */
export function cloudProbe(mode: CloudDebug): CloudProbe
{
    return {
        dither: mode !== "nodither",
        albedo: mode !== "lighting",
        count: mode === "steps" || mode === "handover",
    };
}

/** The shortest march step, in radii (60 m), and how steps lengthen with distance: 3% of it. */
const shortestStep = 60 / radius;
const stepGrowth = 0.03;
/** Beyond this distance (25 km, in radii) the layer is too thin on screen to march: two looks low in it stand for it. */
const marchReach = 25_000 / radius;

/** The first stretch of a ray from the camera inside the layer's top sphere and outside its bottom one, in radii; no cloud unless `any`. */
export function cloudSpan(eye: Vec3, direction: Vec3): { start: Float; end: Float; any: Node<"bool"> }
{
    const b = eye.dot(direction);
    const discTop = b.mul(b).sub(eyeOffsets.y);
    const discBase = b.mul(b).sub(eyeOffsets.x);
    const rootTop = sqrt(max(discTop, 0));
    const rootBase = sqrt(max(discBase, 0));
    const start = max(b.negate().sub(rootTop), 0).toVar();
    const end = b.negate().add(rootTop).toVar();
    If(discBase.greaterThan(0), () =>
    {
        const near = b.negate().sub(rootBase);
        const far = b.negate().add(rootBase);
        If(near.greaterThan(0), () =>
        {
            end.assign(min(end, near));
        }).ElseIf(far.greaterThan(0), () =>
        {
            start.assign(max(start, far));
        });
    });
    return { start, end, any: discTop.greaterThan(0).and(end.greaterThan(start)) };
}

/**
 * Marches a view ray through the layer in at most `steps` steps, itself at most `mostSteps`: eye is the camera relative to the
 * planet's centre in radii, sun the unit direction to the sun, sunlight what reaches a point
 * through the air, jitter a number from 0 to 1 that offsets a pixel's first step.
 */
export function cloudsAlong(eye: Vec3, direction: Vec3, tMax: Float, steps: Float, mostSteps: number, sun: Vec3, sunlight: (point: Vec3) => Vec3, jitter: Float, probe: CloudProbe): CloudSight
{
    const light = vec3(0).toVar();
    const seen = float(0).toVar();
    const depth = float(0).toVar();
    const looks = probe.count ? float(0).toVar() : null;
    const farAlpha = probe.count ? float(0).toVar() : null;
    const { start, end, any } = cloudSpan(eye, direction);
    end.assign(min(end, tMax));
    const span = end.sub(start);
    If(any.and(span.greaterThan(0)), () =>
    {
        // Sunlight, the sun's height and the region's wetness once, at the middle of the stretch;
        // they change slowly along it.
        const middlePoint = eye.add(direction.mul(start.add(span.mul(0.5))));
        const mu = middlePoint.normalize().dot(sun);
        const low = float(1).sub(smoothstep(0, 0.22, mu));
        const bias = regional(middlePoint);
        // Low sun tints the light, gold towards the sun and pink away from it, a step beyond the air's reddening.
        const towardsSun = max(direction.dot(sun), 0);
        const tint = mix(sunsetColour, goldColour, towardsSun.pow(3));
        const reaching = sunlight(middlePoint).mul(mix(vec3(1), tint, low.mul(0.3)));
        const ambient = vec3(reaching.dot(vec3(0.3, 0.5, 0.2)).mul(mix(float(0.5), float(0.3), low)).add(0.005)).mul(shadeColour);
        // A soft brightening looking towards the sun, and a sharp silver lining on thin cloud.
        const glow = towardsSun.pow(8).mul(0.6).add(1);
        const lining = towardsSun.pow(48).mul(2);
        const through = float(1).toVar();

        // One look at the layer: its light and opacity over a stretch ds at distance t.
        const look = (point: Vec3, height: Float, t: Float, ds: Float, seenAt?: (cover: Float) => Float, finest?: number): void =>
        {
            // A pixel seen at a grazing angle covers more of the layer than its distance says.
            const grazing = max(abs(direction.dot(point.normalize())), 0.08);
            const footprint = max(t.mul(pixelAngle).div(grazing), 1e-7);
            const cover = coverage(point, footprint, bias, finest);
            const d = density(cover, height, footprint);
            const alpha = float(1).sub(exp(d.mul(ds).mul(-extinction)));
            // Self-shadow from the cloud above towards the sun, read off the cover's top: dark
            // bases under thick tops, bright wisps. A low sun lights clouds from the side and below.
            const lookHeight = seenAt ? seenAt(cover) : height;
            const sunward = mix(max(topAt(cover).sub(lookHeight), 0).div(max(mu, 0.25)), lookHeight, low);
            const shade = exp(sunward.mul(-3.5)).mul(0.6).add(0.4);
            const direct = shade.mul(lookHeight.mul(0.3).add(0.7)).mul(glow.add(lining.mul(float(1).sub(d))));
            const unpainted = ambient.mul(lookHeight.mul(0.6).add(0.4)).add(reaching.mul(direct));
            const lit = probe.albedo ? unpainted.mul(cloudColour) : unpainted;
            looks?.addAssign(1);
            light.addAssign(lit.mul(alpha).mul(through));
            depth.addAssign(t.mul(alpha).mul(through));
            through.mulAssign(float(1).sub(alpha));
        };

        // Near the camera, march. Steps are short close by and grow with distance, but always
        // cross the stretch in the steps given and never take fewer than four. A per-pixel offset
        // of the first step turns the slices long steps would show into fine grain; short steps
        // don't slice visibly, so only long ones are dithered.
        const nearEnd = min(end, marchReach);
        const nearSpan = nearEnd.sub(start);
        If(nearSpan.greaterThan(0), () =>
        {
            const stepOf = (at: Float): Float => min(max(max(at.mul(stepGrowth), shortestStep), nearSpan.div(steps)), nearSpan.div(4));
            const first = stepOf(start);
            const t = float(start).toVar();
            if (probe.dither) {t.addAssign(first.mul(jitter.sub(1)).mul(smoothstep(1.5, 6, first.div(shortestStep))));}
            Loop(mostSteps + 1, () =>
            {
                const ds = stepOf(t).toVar();
                const from = max(t, start).toVar();
                t.addAssign(ds);
                const to = min(t, nearEnd).toVar();
                If(from.greaterThanEqual(nearEnd).or(through.lessThan(0.01)), () =>
                {
                    Break();
                });
                // A jittered first step can end before the stretch starts; it is skipped, not the march ended.
                If(to.greaterThan(from), () =>
                {
                    const at = from.add(to).mul(0.5);
                    const point = eye.add(direction.mul(at));
                    look(point, heightIn(point), at, to.sub(from));
                });
            });
        });
        // Beyond, two looks low in the layer, each standing for half the far stretch, shaded as
        // the side that faces the camera: tops from above, bases from below.
        const farStart = max(start, marchReach);
        const farSpan = end.sub(farStart);
        const faced = (cover: Float): Float => eyeOffsets.y.greaterThan(0).select(min(topAt(cover), 1), eyeOffsets.x.lessThan(0).select(float(0.1), float(0.5)));
        const nearThrough = farAlpha ? float(through).toVar() : null;
        If(farSpan.greaterThan(0).and(through.greaterThan(0.01)), () =>
        {
            for (const share of [0.25, 0.75])
            {
                const at = farStart.add(farSpan.mul(share));
                look(eye.add(direction.mul(at)).normalize().mul(base + (top - base) * 0.3), float(0.3), at, farSpan.mul(0.5), faced, 5);
            }
        });
        if (farAlpha && nearThrough) {farAlpha.assign(nearThrough.sub(through));}
        seen.assign(float(1).sub(through));
    });
    return { light, alpha: seen, depth: depth.div(max(seen, 1e-4)), ...(looks && farAlpha ? { steps: looks, farAlpha } : {}) };
}

/** How much sunlight the clouds let through to a point below them (radii from the centre), 1 for none. */
export function cloudShadow(point: Vec3, sun: Vec3): Float
{
    const b = point.dot(sun);
    const c = point.dot(point).sub(middle * middle);
    const t = b.negate().add(sqrt(max(b.mul(b).sub(c), 0)));
    const above = point.add(sun.mul(t));
    const cover = coverage(above, float(0.002), regional(above), 5);
    // Full shadow under thick cover, none above the layer's middle or with the sun below the horizon.
    const below = float(1).sub(smoothstep(base, middle, point.length())).mul(smoothstep(-0.05, 0.1, b.div(point.length())));
    return float(1).sub(smoothstep(0, 0.14, cover).mul(below).mul(0.6));
}

/** Updates the clouds' uniforms for the camera's offset from the home planet's centre (metres); once per frame. */
export function updateClouds(x: number, y: number, z: number): void
{
    blown.value = clock.play * wind / radius;
    pixelAngle.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(canvas.height, 1);
    // (r - R)(r + R) rather than r² - R², so the camera's height survives the subtraction.
    const r = Math.hypot(x, y, z) / radius;
    eyeOffsets.value.set((r - base) * (r + base), (r - top) * (r + top));
}
