import { abs, Break, clamp, exp, float, floor, Fn, fract, If, Loop, max, min, mix, renderGroup, smoothstep, sqrt, step, texture, texture3DLevel, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Data3DTexture, Node } from "three/webgpu";
import { Color, RenderTarget, Vector2, Vector3 } from "three/webgpu";

import { clock } from "./clock.ts";
import { detailNoise, shapeNoise, weatherNoise } from "./cloud-noise.ts";
import { color } from "./palette.ts";
import { camera, canvas } from "./renderer.ts";
import { home } from "./system.ts";

// The home planet's clouds, shaded in TSL from noise. They have no mesh of their own: a screen pass
// (src/cloud-pass.ts) marches a view ray through them up to whatever the scene has there, so
// mountains rise through them and flying into one fades the view.
//
// Weather. From orbit the noise reads as weather: broad octaves stretched east-west, sheared into
// bands by latitude and swirled by a twice-warped warp, wetter at the equator and in the storm
// belts, clearer in the subtropics, with whole regions clear or stormy. A second, broader noise
// gives each place a kind of cloud: sheets, heaps or towers. Both are drawn into a map of the
// whole planet, six square faces of a cube side by side, one face redrawn per frame as the wind
// blows, so the march reads a place's weather in one lookup.
//
// Shape. Within 70 km a cloud is a volume between 2.3 and 8 km up. Its kind and cover give a column
// its base and top: sheets are thin, heaps dome up to 4.3 km, towers reach 7.8 km. How deep a point
// lies inside, sideways by the cover and up and down by the column, is carved by a Perlin-Worley
// noise into billows, by a finer Worley noise at the edge and, near the camera, by the same noise
// finer still; what is left sets the density.
//
// March. The same for every pixel: up to 80 steps, 50 m long near the camera and longer by 2.2% of
// the distance, each placed by the frame's jitter. Where the weather map says a sample is clear of
// cloud, beside the cover, under the base or over the top, the step goes on by less than half that
// way; a step into thick cloud counts for less, so a cloud's lit skin gets more than one.
//
// Light. Two samples of the shape towards the sun and the column above give the cloud in the
// sun's way; the sunlight left is summed over three orders of scattering, each dimmer, deeper
// reaching and less forward (after Wrenninge), with a two-lobed phase function, so thin edges
// towards the sun shine and thick bases go grey. The sky's light comes from above and fades with
// the cloud overhead, the ground's from below; high on a tower the bounce is the sunlit deck. The
// sunlight is what the air lets through, tinted gold and pink as the sun nears the horizon.
//
// Far away. From 45 km the volume fades out and by 70 km a shell stands for the clouds: no march
// through them, but a walk along the ray over the weather map's columns, each carved by the shape
// noise at its middle into one top and one bottom. The ray stops where it first goes under a top
// or over a bottom, so tops stand out against what lies behind them, and takes the column's
// thickness there for its alpha and the same light as the volume: the cloud between the place and
// the sun, read off the tops at two places towards it, so slopes away from the sun and what lies
// behind a tower are shaded. Seen from afar the noise is finer than a pixel and fades out; the
// map's columns are left.
//
// The ground under a cloud gets its shadow from the weather map and one lookup of the shape along
// the sun. Like the sky, the maths runs in units of the planet's radius; heights are in metres.

type Vec3 = Node<"vec3">;
type Float = Node<"float">;

const radius = home.radius;
/** Where the weather is read from the noise: 3.5 km above the radius, in radii. */
const middle = 1 + 3500 / radius;
/** The volume's floor and ceiling above the radius, in metres: no cloud reaches below or above. */
const floorHeight = 2300;
const ceilingHeight = 8000;
/** How much light a full cloud stops per metre; about 80 m of sight inside one. */
const extinction = 0.012;
/** Wind speed in m/s; the finer octaves blow a little differently, so clouds change shape as they move. */
const wind = 14;

// --- Uniforms ------------------------------------------------------------------------------

/** How far the wind has blown, in planet radii. */
const blown = uniform(0).setGroup(renderGroup);
/** One pixel's angle at the middle of the screen, in radians, for fading out what is finer than a pixel. */
const pixelAngle = uniform(0.001).setGroup(renderGroup);
/** The camera's squared distance from the centre minus the squared radius of the volume's floor and of its ceiling. */
const shellOffsets = uniform(new Vector2()).setGroup(renderGroup);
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
];

function sample(point: Vec3, frequency: number): Node<"vec4">
{
    // An explicit level, so the lookup is allowed inside loops and branches on WebGPU.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- three/webgpu's Data3DTexture is three's.
    return texture3DLevel(weatherNoise, point.mul(frequency), float(0));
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

/** How cloudy a point is, about -0.5 to 0.5, positive inside a cloud, on top of the regional bias. */
function coverage(point: Vec3, bias: Float): Float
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
    for (const [o, { frequency, weight, ridged }] of octaves.entries())
    {
        // Finer octaves get their own drift and an axis shuffle, so they don't line up.
        const at = o < 2 ? weather : plain.add(vec3(blown.mul(0.7 * o), 0, blown.mul(0.4))).zxy;
        const n = sample(at, frequency).x;
        sum.addAssign((ridged ? float(0.15).sub(abs(n.sub(0.5))) : n.sub(0.5)).mul(weight * 2));
    }
    return sum;
}

// --- The weather map -------------------------------------------------------------------------

/** Pixels along a face of the weather map, and how far a face reaches past its edge so lookups never mix two faces. */
const faceSize = 512;
const faceMargin = 4 / faceSize;
/** How much the cover is raised before it counts, so the carving leaves enough cloud. */
const spread = 0.09;

/** The map holds bytes: the cover from -0.6 to 0.6, heights from the volume's floor to its ceiling. */
const coverScale = 1 / 1.2;
/** Metres inside a cloud per unit of cover: the weather's cover rises about 0.2 over 2.5 km. */
const reachPerCover = 12_000;

/** A column of cloud from its cover and kind: its base and top above the radius, in metres. */
function columnHeights(cover: Float, kind: Float): { base: Float; top: Float }
{
    const rise = sqrt(clamp(cover.add(spread).div(0.22), 0, 1));
    const sheet = float(1).sub(smoothstep(0.2, 0.45, kind));
    // Only the thick middle of a patch of towers rises, and keeps rising with the cover.
    const tower = smoothstep(0.62, 1, kind).mul(smoothstep(0.08, 0.4, cover));
    // A base rises a little towards a cloud's edge; sheets lie higher and thin, towers grow out of heaps.
    const columnBase = mix(float(2400), float(2750), sheet).add(float(1).sub(rise).mul(250));
    const height = mix(rise.mul(smoothstep(0, 0.4, cover).mul(600).add(1300)), rise.mul(700), sheet).add(tower.mul(3500));
    return { base: columnBase, top: columnBase.add(height) };
}

/** The weather map, three faces of a cube by two: the cover, and a column's base and top. */
export const weatherMap = new RenderTarget(3 * faceSize, 2 * faceSize, { depthBuffer: false });

/** What the weather map's pass draws: each face's pixel as the weather in its direction. */
export const weatherPicture = Fn(() =>
{
    const spot = uv().mul(vec2(3, 2));
    const tile = floor(spot);
    const across = fract(spot).mul(2).sub(1).mul(1 + faceMargin);
    const face = tile.x.add(tile.y.mul(3));
    const sign = face.mod(2).mul(2).sub(1);
    const pair = floor(face.mul(0.5));
    const direction = pair.lessThan(0.5).select(vec3(sign, across), pair.lessThan(1.5).select(vec3(across.x, sign, across.y), vec3(across, sign)));
    const point = direction.normalize().mul(middle);
    const wet = regional(point);
    const cover = coverage(point, wet);
    // The kind of cloud, 0 sheets, 0.5 heaps, 1 towers: broad patches, with towers likelier where it is wet.
    const patches = sample(point.add(vec3(blown.mul(0.5), 0, 0)), 1.3).w.mul(0.6).add(sample(point.zxy.add(vec3(0, blown.mul(0.5), 0)), 4.1).w.mul(0.4));
    const broad = patches.sub(0.5).mul(3.2).add(0.5).add(wet.mul(1.5));
    // A finer octave on top, a few km across, so towers stand apart at their own heights.
    const turrets = sample(point.yzx.add(vec3(blown, 0, 0)), 19).w.sub(0.5).mul(0.7);
    const column = columnHeights(cover, clamp(broad.add(turrets), 0, 1));
    return vec4(cover.mul(coverScale).add(0.5), vec2(column.base, column.top).sub(floorHeight).div(ceilingHeight - floorHeight), 1);
})();

/** A column of cloud: its base and top above the radius and how far a point is inside it sideways, all in metres. */
interface Column {
    base: Float;
    top: Float;
    reach: Float;
}

/** The column of cloud over or under a point, from the weather map. */
function columnAt(point: Vec3): Column
{
    const size = abs(point);
    const isX = size.x.greaterThanEqual(size.y).and(size.x.greaterThanEqual(size.z));
    const isY = size.y.greaterThanEqual(size.z);
    const major = isX.select(point.x, isY.select(point.y, point.z));
    const across = isX.select(point.yz, isY.select(point.xz, point.xy)).div(abs(major));
    const face = isX.select(float(0), isY.select(float(2), float(4))).add(step(float(0), major));
    const tile = vec2(face.mod(3), floor(face.div(3)));
    const at = tile.add(across.div(1 + faceMargin).mul(0.5).add(0.5)).div(vec2(3, 2));
    // An explicit level, so the lookup is allowed inside loops and branches.
    const stored = texture(weatherMap.texture, at).level(float(0)).toVar();
    const heights = stored.yz.mul(ceilingHeight - floorHeight).add(floorHeight).toVar();
    return { base: heights.x, top: heights.y, reach: stored.x.sub(0.5).mul(reachPerCover / coverScale).add(spread * reachPerCover).toVar() };
}

/** How dense a column's cloud gets: thin columns are sheets, less dense than heaps. */
function thickOf(column: Column): Float
{
    return mix(float(0.6), float(1), smoothstep(700, 1200, column.top.sub(column.base)));
}

function heightOf(point: Vec3): Float
{
    return point.length().sub(1).mul(radius);
}

/** How often the shape and the detail noise repeat per radius: every 5 km and every 2 km. */
const shapeRepeats = radius / 5000;
const detailRepeats = radius / 2000;
/** The width of a cloud's edge in metres, from clear to full, and how deep the detail noise carves it. */
const softEdge = 90;
const detailCarve = 200;
/** The wisps near the camera: how many times finer than the detail they are and how deep they carve, in metres. */
const wispScale = 4.3;
const wispCarve = 70;

// A noise texture read with a smooth curve between its voxels, so a near cloud shows no creases along the voxel grid.
function smoothNoise(noise: Data3DTexture, point: Vec3, repeats: number, size: number): Float
{
    const at = point.mul(repeats * size).add(0.5);
    const whole = floor(at);
    const part = at.sub(whole);
    const eased = part.mul(part).mul(part.mul(-2).add(3));
    return texture3DLevel(noise, whole.add(eased).sub(0.5).div(size), float(0)).r;
}

/** How deep a point is inside its column before the noise carves it, in metres; negative outside. */
function insideOf(column: Column, height: Float): Float
{
    const upright = min(height.sub(column.base), column.top.sub(height));
    // A smooth minimum, so a cloud's top rounds into its side.
    const blend = clamp(upright.sub(column.reach).div(300).mul(0.5).add(0.5), 0, 1);
    return mix(upright, column.reach, blend).sub(blend.mul(float(1).sub(blend)).mul(300));
}

/**
 * The density of a column round a point, 0 to 1, averaged over `climb` metres up and down, what a
 * step covers of the column's height, so a long step never misses a thin cloud: `edge` is the
 * edge's width in metres, `fine` how much of the detail shows (0 leaves it out).
 */
function densityAt(point: Vec3, column: Column, edge: Float, climb: Float, fine: Float | null): Float
{
    const up = point.length();
    const centre = up.sub(1).mul(radius);
    const low = max(centre.sub(climb), column.base);
    const high = min(centre.add(climb), column.top);
    const height = low.add(high).mul(0.5);
    const inside = insideOf(column, height);
    const density = float(0).toVar();
    If(inside.greaterThan(0).and(high.greaterThan(low)), () =>
    {
        const drifted = point.mul(height.div(radius).add(1).div(up)).add(vec3(blown, 0, blown.mul(-0.4)));
        const shape = smoothNoise(shapeNoise, drifted, shapeRepeats, 64);
        // Bases stay flatter than tops and sides.
        // Thin columns are carved less, the tallest, the towers, deepest.
        const tall = column.top.sub(column.base);
        // Seen with a wide edge, from far off, the billows are finer than a step: carved less, they don't speckle.
        const carve = clamp(tall.mul(0.55), 150, 900).add(smoothstep(2400, 5000, tall).mul(700)).mul(float(1).sub(smoothstep(250, 600, edge).mul(0.4)));
        const carved = inside.sub(float(1).sub(shape).mul(carve).mul(smoothstep(-200, 700, height.sub(column.base)).mul(0.7).add(0.3))).toVar();
        if (fine)
        {
            If(carved.greaterThan(0).and(carved.lessThan(edge.add(detailCarve + wispCarve))).and(fine.greaterThan(0)), () =>
            {
                const detail = smoothNoise(detailNoise, drifted.add(vec3(0, blown.mul(0.3), 0)), detailRepeats, 32);
                carved.subAssign(float(1).sub(detail).mul(detailCarve).mul(fine));
                // Near the camera the same noise again, four times finer, frays the edge into wisps.
                const crisp = float(1).sub(smoothstep(100, 220, edge)).mul(fine);
                If(crisp.greaterThan(0), () =>
                {
                    const wisps = smoothNoise(detailNoise, drifted.zxy.add(vec3(blown.mul(0.2), 0, 0)), detailRepeats * wispScale, 32);
                    carved.subAssign(float(1).sub(wisps).mul(wispCarve).mul(crisp));
                });
            });
        }
        density.assign(clamp(carved.div(edge), 0, 1).mul(thickOf(column)).mul(high.sub(low).div(climb.mul(2))));
    });
    return density;
}

// --- What the sky calls ----------------------------------------------------------------------

/** The clouds along a view ray from the camera, up to tMax (radii). */
export interface CloudSight {
    /** The clouds' light as seen up close, before the air in front; premultiplied by alpha. */
    light: Vec3;
    alpha: Float;
    /** How far the clouds are, on average weighted by what is seen of them, in radii. */
    depth: Float;
    /** For debug views (with `count`): the steps taken, and the share of alpha the shell gave. */
    steps?: Float;
    farAlpha?: Float;
}

/**
 * What a debug view changes in the march: whether its steps are jittered, whether the light takes
 * the clouds' colour, whether steps and the shell's alpha are counted, and where the volume fades
 * into the shell. Off, the march is exactly the normal one, so a debug view costs nothing until it
 * is shown.
 */
export interface CloudProbe {
    dither: boolean;
    albedo: boolean;
    count: boolean;
    /** Where the volume starts to fade into the shell and where only the shell is left, in metres from the camera. */
    fade: readonly [number, number];
}

/**
 * A cloud debug view: off, alpha, march steps, lighting alone, sky against ground, no jitter, the
 * volume against the shell, the history's weight, the shell alone or the volume as far as it goes.
 */
export type CloudDebug = "off" | "alpha" | "steps" | "lighting" | "skyground" | "nodither" | "handover" | "history" | "shell" | "volume";

/** The distances the volume fades into the shell over: normally, with the shell alone and with the volume as far as its steps reach. */
const fades = { normal: [45_000, 70_000], shell: [100, 200], volume: [150_000, 200_000] } as const;

/** How a debug view marches the clouds. */
export function cloudProbe(mode: CloudDebug): CloudProbe
{
    return {
        dither: mode !== "nodither",
        albedo: mode !== "lighting",
        count: mode === "steps" || mode === "handover",
        fade: mode === "shell" ? fades.shell : (mode === "volume" ? fades.volume : fades.normal),
    };
}

/** The most steps a ray's march takes through the volume, and along the shell. */
export const mostSteps = 80;
export const shellSteps = 40;
/** The shortest march step, in radii (50 m), and how steps lengthen with distance. */
const shortestStep = 50 / radius;
const stepGrowth = 0.022;
/** The most a step dims what lies behind it, as an optical depth: a step into thick cloud counts for less length and the next one follows sooner, so a cloud's lit skin gets more than one step. */
const deepestStep = 0.6;
/** How much of the cloud's extinction dims the sunlight inside it: the rest is scattered on, not lost. */
const sunDimming = 0.5;
/** The volume's floor and ceiling from the centre, in radii. */
const floorRadius = 1 + floorHeight / radius;
const ceilingRadius = 1 + ceilingHeight / radius;

/** The first stretch of a ray from the camera through the clouds' volume, in radii; no cloud unless `any`. */
export function cloudSpan(eye: Vec3, direction: Vec3): { start: Float; end: Float; any: Node<"bool"> }
{
    const b = eye.dot(direction);
    // Near the layer the offsets keep the camera's height. From far out b² is too coarse to take them
    // from, and the ray's closest distance to the centre gives the same without the large numbers.
    const closest = eye.cross(direction).length();
    const far = eye.dot(eye).greaterThan(4);
    const inside = (sphere: number, offset: Float): Float => far.select(float(sphere).sub(closest).mul(float(sphere).add(closest)), b.mul(b).sub(offset));
    const discTop = inside(ceilingRadius, shellOffsets.y);
    const discBase = inside(floorRadius, shellOffsets.x);
    const rootTop = sqrt(max(discTop, 0));
    const rootBase = sqrt(max(discBase, 0));
    const start = max(b.negate().sub(rootTop), 0).toVar();
    const end = b.negate().add(rootTop).toVar();
    If(discBase.greaterThan(0), () =>
    {
        const near = b.negate().sub(rootBase);
        const beyond = b.negate().add(rootBase);
        If(near.greaterThan(0), () =>
        {
            end.assign(min(end, near));
        }).ElseIf(beyond.greaterThan(0), () =>
        {
            start.assign(max(start, beyond));
        });
    });
    return { start, end, any: discTop.greaterThan(0).and(end.greaterThan(start)) };
}

// Henyey and Greenstein's phase function, scaled so light scattered evenly is 1.
function phase(cosine: Float, g: number): Float
{
    return float(1 - g * g).div(float(1 + g * g).sub(cosine.mul(2 * g)).pow(1.5));
}

/** How wide the shell takes a cloud's edge, in metres, as the volume does from afar, and at most, from far out. */
const shellEdge = 600;
const farEdge = 4000;
/** The cloud the sunlight crosses before any look at the shell, in metres: a skin, and more of it the lower the sun; set so the shell is as bright as the volume where they meet. */
const shellSkin = { deep: 170, slanted: 60 };
/** What the shape noise comes to on average: what a column is carved by once the noise is finer than a pixel. */
const shapeMean = 0.5;

/** A column as the shell sees it, after carving, in metres: its bottom and top above the radius, no cloud where the top is not above the bottom, and how far inside the cloud it is sideways; and the noise that carved it. */
interface Carved {
    low: Float;
    high: Float;
    inner: Float;
    shape: Float;
}

function carvedColumn(point: Vec3, column: Column, shown: Float): Carved
{
    const tall = column.top.sub(column.base);
    const low = float(column.base).toVar();
    const high = float(column.base).sub(1).toVar();
    const inner = float(0).toVar();
    const shape = float(shapeMean).toVar();
    If(column.reach.greaterThan(0).and(tall.greaterThan(0)), () =>
    {
        If(shown.greaterThan(0), () =>
        {
            const drifted = point.mul(column.base.add(tall.mul(0.5)).div(radius).add(1).div(point.length())).add(vec3(blown, 0, blown.mul(-0.4)));
            shape.assign(mix(shape, smoothNoise(shapeNoise, drifted, shapeRepeats, 64), shown));
        });
        // As the volume carves a column seen from afar: its top and side by all of it, its bottom by less.
        // The top comes down towards the cloud's edge, so a cloud is a dome and not a slab.
        const carve = float(1).sub(shape).mul(clamp(tall.mul(0.55), 150, 900).add(smoothstep(2400, 5000, tall).mul(700))).mul(0.6);
        inner.assign(column.reach.sub(carve));
        low.assign(column.base.add(carve.mul(0.4)));
        high.assign(low.add(min(tall.sub(carve.mul(1.4)), inner.mul(3))));
    });
    return { low, high, inner, shape };
}

/**
 * Marches a view ray through the clouds: eye is the camera relative to the planet's centre in
 * radii, sun the unit direction to the sun, sunlight what reaches a point through the air, jitter
 * a number from 0 to 1 that places a pixel's steps.
 */
export function cloudsAlong(eye: Vec3, direction: Vec3, tMax: Float, sun: Vec3, sunlight: (point: Vec3) => Vec3, jitter: Float, probe: CloudProbe): CloudSight
{
    const light = vec3(0).toVar();
    const seen = float(0).toVar();
    const depth = float(0).toVar();
    const looks = probe.count ? float(0).toVar() : null;
    const farAlpha = probe.count ? float(0).toVar() : null;
    const fadeFrom = probe.fade[0] / radius;
    const fadeTo = probe.fade[1] / radius;
    const shell = cloudSpan(eye, direction);
    const shellEnd = min(shell.end, tMax);
    If(shell.any.and(shellEnd.greaterThan(shell.start)), () =>
    {
        // Low sun tints the light, gold towards the sun and pink away from it, a step beyond the air's reddening.
        const cosine = direction.dot(sun);
        const towardsSun = max(cosine, 0);
        const tint = mix(sunsetColour, goldColour, towardsSun.pow(3));
        /** The light at a point of the layer: the sun's height there, the sunlight that reaches it, the sky's and the ground's. */
        const lightAt = (point: Vec3): { mu: Float; reaching: Vec3; ambient: Vec3; bounce: Vec3 } =>
        {
            const mu = point.normalize().dot(sun).toVar();
            const low = float(1).sub(smoothstep(0, 0.22, mu)).toVar();
            const reaching = sunlight(point).mul(mix(vec3(1), tint, low.mul(0.3))).toVar();
            const brightness = reaching.dot(vec3(0.3, 0.5, 0.2));
            const ambient = vec3(brightness.mul(mix(float(0.65), float(0.35), low)).add(0.005)).mul(shadeColour).toVar();
            return { mu, reaching, ambient, bounce: vec3(brightness.mul(max(mu, 0)).mul(0.12)).toVar() };
        };
        const through = float(1).toVar();
        const add = (lit: Vec3, alpha: Float, t: Float): void =>
        {
            light.addAssign((probe.albedo ? lit.mul(cloudColour) : lit).mul(alpha).mul(through));
            depth.addAssign(t.mul(alpha).mul(through));
            through.mulAssign(float(1).sub(alpha));
        };

        // Three orders of scattering, each with half the light, 0.3 of the dimming and half the
        // forward lean of the one before; scaled so a sunlit face comes out about 1.
        const orders = [0, 1, 2].map(order => ({
            weight: 0.62 * 0.5 ** order,
            dimming: 0.3 ** order,
            lobes: mix(phase(cosine, -0.25 * 0.5 ** order), phase(cosine, 0.5 * 0.5 ** order), 0.6).toVar(),
        }));
        /**
         * The light of a place in a cloud: sunDepth is the cloud in the sun's way as an optical depth,
         * veil what the ray has gone through on top of it, for the powder; over and under are the
         * metres of cloud above and below, full how much of a column the cloud above is.
         */
        const litBy = (from: ReturnType<typeof lightAt>, sunDepth: Float, veil: Float, over: Float, under: Float, full: Float): Vec3 =>
        {
            const direct = float(0).toVar();
            for (const { weight, dimming, lobes } of orders) {direct.addAssign(exp(sunDepth.mul(-dimming)).mul(lobes).mul(weight));}
            // Powder: a thin edge facing the camera has scattered little light towards it yet; what the
            // ray already went through counts, so a top seen along itself shows no dark rim.
            const powder = float(1).sub(exp(sunDepth.add(veil).mul(-2)));
            direct.mulAssign(mix(float(1), powder, float(1).sub(towardsSun).mul(0.35)));
            // The sky's light fades with the cloud overhead, the ground's with the cloud below;
            // high in a tower the light from below is the sunlit deck round it.
            const overhead = exp(over.mul(full).mul(-0.0008));
            const beneath = exp(under.mul(-0.0008));
            const deck = smoothstep(1500, 3000, under).mul(3);
            return from.reaching.mul(direct).add(from.ambient.mul(overhead.mul(0.65).add(0.35))).add(from.bounce.mul(beneath.add(deck)));
        };

        // The volume. Sunlight and the sun's height once for the ray, a way into the layer; they change
        // slowly along it. Not at its middle: that jumps where the ground cuts the ray short, and the light with it.
        const marchEnd = min(shellEnd, fadeTo);
        const near = lightAt(eye.add(direction.mul(shell.start.add(min(shellEnd.sub(shell.start).mul(0.5), 12_000 / radius)))));
        const t = float(shell.start).toVar();
        Loop(mostSteps, ({ i }) =>
        {
            If(t.greaterThanEqual(marchEnd).or(through.lessThan(0.02)), () =>
            {
                Break();
            });
            // A step is never shorter than what crosses the rest in the steps left, each longer than the last by the same share.
            const from = max(t, shortestStep);
            const needed = from.mul(exp(marchEnd.div(from).log().div(float(mostSteps).sub(float(i)))).sub(1));
            const length = max(max(t.sub(shell.start.mul(0.7)).mul(stepGrowth), shortestStep), needed).toVar();
            const placed = probe.dither ? jitter : float(0.5);
            const at = t.add(length.mul(placed)).toVar();
            const point = eye.add(direction.mul(at)).toVar();
            const metres = length.mul(radius).toVar();
            const column = columnAt(point);
            const height = heightOf(point).toVar();
            const climb = max(abs(direction.dot(point.normalize())).mul(metres).mul(0.5), 20).toVar();
            // How far the sample is from cloud: beside the cover, under the base or over the top. The map's
            // columns slope by at most about 1.5, so going on by less than half that way meets none.
            const clear = max(max(column.reach.negate().mul(0.5), column.base.sub(height).sub(climb).mul(0.5)), height.sub(climb).sub(column.top).mul(0.4));
            looks?.addAssign(1);
            If(clear.greaterThan(0), () =>
            {
                length.assign(max(length, clear.div(radius)));
            }).Else(() =>
            {
                // Long steps see a wider edge and less of the detail, which would only be grain.
                const edge = clamp(metres.mul(0.8), softEdge, shellEdge).toVar();
                const fine = float(1).sub(smoothstep(250, 900, metres)).toVar();
                const density = densityAt(point, column, edge, climb, fine).toVar();
                If(density.greaterThan(0), () =>
                {
                    // The cloud in the sun's way: a near sample of the shape with its detail, a farther one without, then the column above.
                    const reachSun = clamp(metres, 150, 400).toVar();
                    const sunward = densityAt(point.add(sun.mul(reachSun.mul(0.6).div(radius))), column, edge, climb, fine);
                    const beyond = densityAt(point.add(sun.mul(reachSun.mul(2.2).div(radius))), column, edge, climb, null);
                    const full = clamp(column.reach.div(0.22 * reachPerCover), 0, 1);
                    const above = max(min(column.top.sub(height).div(max(near.mu, 0.12)), 3000).sub(reachSun.mul(3)), 0).mul(full).mul(0.5);
                    const sunDepth = density.mul(0.3).add(sunward.mul(0.9)).add(beyond.mul(1.8)).mul(reachSun).add(above.mul(thickOf(column))).mul(extinction * sunDimming).toVar();
                    const lit = litBy(near, sunDepth, float(1).sub(through).mul(2), column.top.sub(height), height.sub(column.base), full);
                    // A step into thick cloud counts for less length, and the next one follows sooner.
                    const taken = min(metres, float(deepestStep / extinction).div(density));
                    const alpha = float(1).sub(exp(density.mul(taken).mul(float(1).sub(smoothstep(fadeFrom, fadeTo, at))).mul(-extinction)));
                    add(lit, alpha, at);
                    length.assign(taken.div(radius));
                });
            });
            // The step stood for its length round the sample.
            t.assign(at.add(length.mul(float(1).sub(placed))));
        });

        // What little the march's last step left through is taken as nothing.
        If(through.lessThan(0.02), () =>
        {
            through.assign(0);
        });

        // The shell, fading in where the volume fades out. The ray walks over the map's columns as the
        // march does over clear air, by a pixel's width at least; where it comes to be inside a carved
        // column, it is taken back to where it went in and the column shown there. A cloud shows as
        // much as the thickest column the ray meets inside it, not as its way through it is long, so
        // clouds seen along the layer don't streak.
        const nearThrough = farAlpha ? float(through).toVar() : null;
        const shellStart = max(shell.start, fadeFrom);
        If(shellEnd.greaterThan(shellStart).and(through.greaterThan(0.02)), () =>
        {
            const s = float(shellStart).toVar();
            /** The last place the ray was outside cloud, and the deepest column shown of the cloud it is in, as an optical depth. */
            const outside = float(shellStart).toVar();
            const deepest = float(0).toVar();
            const left = float(shellSteps).toVar();
            const placed = probe.dither ? jitter.mul(0.8).add(0.6) : float(1);
            /** A place along the ray: the point, its height and its column, carved; the noise fades out as its cells shrink to a pixel. */
            const placeAt = (along: Float): Carved & { point: Vec3; height: Float; column: Column; fine: Float; footprint: Float } =>
            {
                const point = eye.add(direction.mul(along)).toVar();
                const column = columnAt(point);
                // The history is half the canvas each way, so one of its pixels is two wide.
                const footprint = along.mul(pixelAngle).mul(2 * radius).toVar();
                const fine = float(1).sub(smoothstep(500, 1500, footprint)).toVar();
                return { point, height: heightOf(point).toVar(), column, fine, footprint, ...carvedColumn(point, column, fine) };
            };
            /**
             * The optical depth a carved column shows, seen along the ray: near a cloud's edge and in a
             * thin one the cloud is all edge, as in the volume. The edge widens with a pixel: it stands
             * for the broken cloud there, whose gaps are finer than a pixel, and from far out leaves
             * the thick of the weather standing clear of the rest.
             */
            const depthOf = (column: Column, carved: Carved, point: Vec3, footprint: Float): Float =>
            {
                const thickness = max(carved.high.sub(carved.low), 0);
                const slant = max(abs(direction.dot(point.normalize())), 0.25);
                const edge = clamp(footprint.mul(0.67), shellEdge, farEdge);
                return thickness.div(slant).mul(min(clamp(thickness.div(4 * shellEdge), 0, 1), clamp(carved.inner.div(edge), 0, 1))).mul(thickOf(column)).mul(extinction);
            };
            Loop(shellSteps, () =>
            {
                If(s.greaterThanEqual(shellEnd).or(through.lessThan(0.02)), () =>
                {
                    Break();
                });
                looks?.addAssign(1);
                const here = placeAt(s);
                // No shorter than a pixel is wide there, up to a thin cloud's thickness, nor than what crosses the rest in the steps left.
                const least = max(mix(float(500), float(100), here.fine).mul(placed).div(radius), shellEnd.sub(s).div(left)).toVar();
                const step = float(least).toVar();
                const clear = max(max(here.column.reach.negate().mul(0.5), here.column.base.sub(here.height).mul(0.5)), here.height.sub(here.column.top).mul(0.4));
                const inside = min(here.height.sub(here.low), here.high.sub(here.height)).toVar();
                If(clear.greaterThan(0).or(inside.lessThanEqual(0)), () =>
                {
                    outside.assign(s);
                    deepest.assign(0);
                    // Over a carved top the ray may go on by a share of its height above it.
                    const over = here.high.greaterThan(here.low).select(here.height.sub(here.high).mul(0.25), 0);
                    step.assign(max(least, max(clear, over).div(radius)));
                }).Else(() =>
                {
                    const found = depthOf(here.column, here, here.point, here.footprint);
                    If(found.greaterThan(deepest.mul(1.5).add(0.05)), () =>
                    {
                        // Going in: halve the way back to the last place outside, to land on the cloud's face.
                        const hit = float(s).toVar();
                        If(deepest.lessThanEqual(0).and(s.greaterThan(outside)), () =>
                        {
                            const clearOf = float(outside).toVar();
                            Loop(3, () =>
                            {
                                const middle = clearOf.add(hit).mul(0.5).toVar();
                                const tried = placeAt(middle);
                                If(min(tried.height.sub(tried.low), tried.high.sub(tried.height)).greaterThan(0), () =>
                                {
                                    hit.assign(middle);
                                }).Else(() =>
                                {
                                    clearOf.assign(middle);
                                });
                            });
                        });
                        const face = placeAt(hit);
                        const thickness = max(face.high.sub(face.low), 0).toVar();
                        const shown = max(depthOf(face.column, face, face.point, face.footprint), deepest).toVar();
                        const from = lightAt(face.point);
                        // The cloud in the sun's way: a skin, the column above, and what stands above the way to
                        // the sun at a near place, which shades slopes that face away, and a far one, for a
                        // tower's shadow on the deck.
                        const over = clamp(face.high.sub(face.height), 0, thickness).toVar();
                        const steep = max(from.mu, 0.12);
                        // Each place is as far towards the sun as the sun's way rises by `rise` metres on the way.
                        const towards = (rise: number): { blocked: Float; clearance: Float } =>
                        {
                            const reach = float(rise).div(steep);
                            const there = face.point.add(sun.mul(reach.div(radius))).toVar();
                            const carved = carvedColumn(there, columnAt(there), face.fine);
                            const height = heightOf(there).toVar();
                            const cloud = max(carved.high.sub(carved.low), 0);
                            return { blocked: min(clamp(carved.high.sub(max(height, carved.low)), 0, cloud).div(steep), 3000), clearance: height.sub(cloud.greaterThan(0).select(carved.high, height.sub(rise))).div(rise) };
                        };
                        const [close, beyond] = [towards(250), towards(1200)];
                        const full = clamp(face.column.reach.div(0.22 * reachPerCover), 0, 1);
                        const blocked = close.blocked.add(beyond.blocked).mul(0.5).add(max(min(over.div(steep), 3000).sub(1200), 0).mul(full).mul(0.5));
                        const sunDepth = blocked.mul(thickOf(face.column)).add(min(float(shellSkin.slanted).div(max(from.mu, 0.1)).add(shellSkin.deep), thickness.mul(0.4))).mul(extinction * sunDimming).toVar();
                        // The near place gives the top's slope along the sun's way: level ground clears it by all
                        // of its rise, a slope towards the sun by more, one away by less. Seen from above, a top
                        // that leans to the sun is brighter. Where the noise carved deep the top lies in a hollow
                        // between billows, which gets less light.
                        const lean = clamp(close.clearance, 0.3, 1.7).sub(1).mul(smoothstep(0, 0.3, face.high.sub(face.height).div(max(thickness, 1)).oneMinus())).mul(0.45);
                        const hollow = smoothstep(0.2, 0.8, face.shape).sub(0.5).mul(0.4);
                        // From far out, where no billow is left to tell them apart, a deep cloud throws back more light than a thin one.
                        const deep = smoothstep(400, 3600, thickness).mul(0.6).sub(0.15).mul(float(1).sub(face.fine));
                        const lit = litBy(from, sunDepth, shown, over, thickness.sub(over), full).mul(lean.add(hollow).add(deep).add(1));
                        const alpha = float(1).sub(exp(deepest.sub(shown))).mul(smoothstep(fadeFrom, fadeTo, hit));
                        add(lit, alpha, hit);
                        deepest.assign(shown);
                    });
                    step.assign(max(least, inside.mul(0.5).div(radius)));
                });
                s.addAssign(step);
                left.subAssign(1);
            });
        });
        if (farAlpha && nearThrough) {farAlpha.assign(nearThrough.sub(through));}
        seen.assign(float(1).sub(through));
    });
    return { light, alpha: seen, depth: depth.div(max(seen, 1e-4)), ...(looks && farAlpha ? { steps: looks, farAlpha } : {}) };
}

/** The height above the radius, in radii, where a ground point's shadow is looked up: low in the heaps. */
const shadowHeight = 1 + 3100 / radius;

/** How much sunlight the clouds let through to a point below them (radii from the centre), 1 for none. */
export function cloudShadow(point: Vec3, sun: Vec3): Float
{
    const b = point.dot(sun);
    const c = point.dot(point).sub(shadowHeight * shadowHeight);
    const t = b.negate().add(sqrt(max(b.mul(b).sub(c), 0)));
    const above = point.add(sun.mul(t));
    const column = columnAt(above);
    const thickness = column.top.sub(column.base);
    // The column's middle carved by the shape there, softer the lower the sun; thin columns let more through.
    const cloud = densityAt(above.normalize().mul(column.base.add(thickness.mul(0.5)).div(radius).add(1)), column, float(400).div(max(b.div(point.length()), 0.15)), float(20), null).mul(smoothstep(0, 900, thickness).mul(0.6).add(0.4));
    // None above the clouds' floor or with the sun below the horizon.
    const below = float(1).sub(smoothstep(1 + (floorHeight - 800) / radius, shadowHeight, point.length())).mul(smoothstep(-0.05, 0.1, b.div(point.length())));
    return float(1).sub(cloud.mul(below).mul(0.6));
}

/** Updates the clouds' uniforms for the camera's offset from the home planet's centre (metres); once per frame. */
export function updateClouds(x: number, y: number, z: number): void
{
    blown.value = clock.play * wind / radius;
    pixelAngle.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(canvas.height, 1);
    // (r - R)(r + R) rather than r² - R², so the camera's height survives the subtraction.
    const r = Math.hypot(x, y, z) / radius;
    shellOffsets.value.set((r - floorRadius) * (r + floorRadius), (r - ceilingRadius) * (r + ceilingRadius));
}

/** How far the wind has blown the clouds, in metres; the weather map is redrawn as it grows. */
export function cloudsBlown(): number
{
    return blown.value * radius;
}
