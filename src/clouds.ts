import { abs, Break, clamp, exp, float, floor, Fn, fract, If, Loop, max, min, mix, renderGroup, smoothstep, sqrt, step, texture, texture3DLevel, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Data3DTexture, Node } from "three/webgpu";
import { Color, LinearMipmapLinearFilter, RenderTarget, Vector2, Vector3 } from "three/webgpu";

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
// Shape. Within 50 km a cloud is a volume between 2.3 and 8 km up. Its kind and cover give a column
// its base and top: sheets are thin, heaps dome up to 4.3 km, towers reach 7.8 km. How deep a point
// lies inside, sideways by the cover and up and down by the column, is carved by a Perlin-Worley
// noise into billows, by a finer Worley noise at the edge and, near the camera, by the same noise
// finer still; what is left sets the density.
//
// Motion. The clouds keep a clock of their own, 20 times the scene's, so they visibly sail and
// change while the ship and the sun keep real time. Everything moves one way, with the wind: the
// shape noise a little faster than the weather and the detail a little faster still, so the layers
// slide through each other and heaps billow and edges fray and dissolve even seen from a ship that
// drifts with the wind, without the air stirring in several directions at once; both also rise
// gently along the camera's up. Only translations: nothing scales the noise, so clouds keep their
// size however long the clock runs. Earlier churns stay selectable with `?churn=` for comparing.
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
// Far away. From 30 km the volume fades out and by 50 km a painting stands for the clouds: one
// sphere 3.6 km up, drawn by the composite pass for every pixel of the canvas with no history, so
// it stays sharp while the camera moves. It is painted from the weather map, read as coarsely as a
// pixel is wide, and a few finer octaves of the weather's noise, each faded out before it is finer
// than a pixel. Its light is made up to look good, not worked out: white where the cloud is thick,
// clear where it is thin, darker where the map's tops rise towards the sun, warm near the
// terminator.
//
// Near high ground. Mountains stand higher than the clouds' floor; round a camera near such ground
// the cloud is lifted clear of it, so the view from a mountain is not a white wall.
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
/**
 * How much faster than the scene clock the clouds' own clock runs: at the real wind a cloud takes
 * over a minute to cross its own width, and from any height it looks painted on. The ship, the sun
 * and the clock stay real time.
 */
const timeLapse = 20;
/** The way the wind blows the shape through the noise, per unit of `blown`: the clouds themselves move the opposite way. */
const windWay = [1, 0, -0.4] as const;
/**
 * How the shape and the detail churn, picked with `?churn=` for comparing (default `mix`):
 * - `rise`: both rise through the columns by scaling the sample radially (2.5 and 6 m/s), the
 *   detail and wisps drifting a little across; the noise shrinks sideways as the clock runs.
 * - `side`: both slide at 2.5 and 6 m/s along fixed directions across the wind.
 * - `wind`: both move with the wind, the shape 5% and the detail 15% faster than the weather.
 * - `calm`: the same at half the speed-up.
 * - `mix`: `calm`, plus a rise along the camera's up of 1.25 and 3 m/s that never scales the noise.
 */
type Churn = { ahead: [number, number]; rise: [number, number]; lift: [number, number]; side: [number, number]; crossDrift: boolean };
const churns = {
    rise: { ahead: [0, 0], rise: [2.5, 6], lift: [0, 0], side: [0, 0], crossDrift: true },
    side: { ahead: [0, 0], rise: [0, 0], lift: [0, 0], side: [2.5, 6], crossDrift: true },
    wind: { ahead: [0.05, 0.15], rise: [0, 0], lift: [0, 0], side: [0, 0], crossDrift: false },
    calm: { ahead: [0.025, 0.075], rise: [0, 0], lift: [0, 0], side: [0, 0], crossDrift: false },
    mix: { ahead: [0.025, 0.075], rise: [0, 0], lift: [1.25, 3], side: [0, 0], crossDrift: false },
} satisfies Record<string, Churn>;
const churnName = typeof location !== "undefined" ? new URLSearchParams(location.search).get("churn") ?? "mix" : "mix";
const churn: Churn = Object.hasOwn(churns, churnName) ? churns[churnName as keyof typeof churns] : churns.mix;
const shapeSideWay = normalised([0.3, 0.9, 0.3]);
const detailSideWay = normalised([-0.5, 0.4, 0.75]);

function normalised(v: [number, number, number]): [number, number, number]
{
    const length = Math.hypot(...v);
    return [v[0] / length, v[1] / length, v[2] / length];
}

// --- Uniforms ------------------------------------------------------------------------------

/** How far the wind has blown, in planet radii. */
const blown = uniform(0).setGroup(renderGroup);
/** How far the shape noise has slid through the weather along the wind, in planet radii, wrapped by the noise's period. */
const shapeSlid = uniform(new Vector3()).setGroup(renderGroup);
/** How far the detail noise has slid through the shape along the wind, in planet radii, wrapped by its period. */
const detailSlid = uniform(new Vector3()).setGroup(renderGroup);
/** For `?churn=rise`: how far the shape and the detail have risen by scaling, in planet radii. */
const shapeRisen = uniform(0).setGroup(renderGroup);
const detailRisen = uniform(0).setGroup(renderGroup);
/** For `?churn=rise` and `side`: how much the detail and the wisps also drift across the wind, per unit of `blown`. */
const crossDrift = uniform(churn.crossDrift ? 1 : 0).setGroup(renderGroup);
/** One pixel's angle at the middle of the screen, in radians, for fading out what is finer than a pixel. */
const pixelAngle = uniform(0.001).setGroup(renderGroup);
/** The camera's squared distance from the centre minus the squared radius of the volume's floor and of its ceiling. */
const shellOffsets = uniform(new Vector2()).setGroup(renderGroup);
/** The same for the painting's sphere. */
const paintOffset = uniform(0).setGroup(renderGroup);
/** The height above the radius, in metres, that the cloud near the camera is cleared up to: just over the ground under a camera near it. */
const clearedTo = uniform(0).setGroup(renderGroup);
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
// Coarser levels for the painting of far clouds; the march reads the finest.
weatherMap.texture.generateMipmaps = true;
weatherMap.texture.minFilter = LinearMipmapLinearFilter;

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

/** Where the weather map holds the weather in a point's direction. */
function mapSpot(point: Vec3): Node<"vec2">
{
    const size = abs(point);
    const isX = size.x.greaterThanEqual(size.y).and(size.x.greaterThanEqual(size.z));
    const isY = size.y.greaterThanEqual(size.z);
    const major = isX.select(point.x, isY.select(point.y, point.z));
    const across = isX.select(point.yz, isY.select(point.xz, point.xy)).div(abs(major));
    const face = isX.select(float(0), isY.select(float(2), float(4))).add(step(float(0), major));
    const tile = vec2(face.mod(3), floor(face.div(3)));
    return tile.add(across.div(1 + faceMargin).mul(0.5).add(0.5)).div(vec2(3, 2));
}

/** The column of cloud over or under a point, from the weather map. */
function columnAt(point: Vec3): Column
{
    const at = mapSpot(point);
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
/** Metres over which the shape, the detail and the wisps all repeat a whole number of times: what the churn's offsets are wrapped by. */
const slideWrap = 20000;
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
        // The noise slides through the column as it drifts, so the billows churn.
        const direction = point.div(up);
        const drifted = direction.mul(height.div(radius).add(1).sub(shapeRisen)).add(vec3(blown.mul(windWay[0]), 0, blown.mul(windWay[2]))).add(shapeSlid);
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
                // The detail slides through the shape a little faster with the wind, so the edges fray and dissolve as they go.
                const frayed = drifted.add(detailSlid).sub(direction.mul(detailRisen));
                const detail = smoothNoise(detailNoise, frayed.add(vec3(0, blown.mul(crossDrift).mul(0.3), 0)), detailRepeats, 32);
                carved.subAssign(float(1).sub(detail).mul(detailCarve).mul(fine));
                // Near the camera the same noise again, four times finer, frays the edge into wisps.
                const crisp = float(1).sub(smoothstep(100, 220, edge)).mul(fine);
                If(crisp.greaterThan(0), () =>
                {
                    const wisps = smoothNoise(detailNoise, frayed.zxy.add(vec3(blown.mul(crossDrift).mul(0.2), 0, 0)), detailRepeats * wispScale, 32);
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
    /** For debug views (with `count`): the steps taken. */
    steps?: Float;
}

/**
 * What a debug view changes in the march: whether its steps are jittered, whether the light takes
 * the clouds' colour and whether steps are counted. Off, the march is exactly the normal one, so a
 * debug view costs nothing until it is shown.
 */
export interface CloudProbe {
    dither: boolean;
    albedo: boolean;
    count: boolean;
}

/**
 * A cloud debug view: off, alpha, march steps, lighting alone, sky against ground, no jitter, the
 * volume against the painting, the history's weight.
 */
export type CloudDebug = "off" | "alpha" | "steps" | "lighting" | "skyground" | "nodither" | "handover" | "history";

/** How a debug view marches the clouds. */
export function cloudProbe(mode: CloudDebug): CloudProbe
{
    return { dither: mode !== "nodither", albedo: mode !== "lighting", count: mode === "steps" };
}

/** The most steps a ray's march takes through the volume. */
export const mostSteps = 80;
/** Where the volume starts to fade into the painting and where only the painting is left, in radii from the camera. */
const fadeFrom = 30_000 / radius;
const fadeTo = 50_000 / radius;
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

/** The widest a cloud's edge gets, in metres, seen from afar with long steps. */
const widestEdge = 600;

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
                const edge = clamp(metres.mul(0.8), softEdge, widestEdge).toVar();
                const fine = float(1).sub(smoothstep(250, 900, metres)).toVar();
                // Near a camera on high ground the cloud is lifted clear of the ground; farther off it stands as it is.
                const lifted = max(smoothstep(clearedTo, clearedTo.add(500), height), smoothstep(3000, 12_000, at.mul(radius)));
                const density = densityAt(point, column, edge, climb, fine).mul(lifted).toVar();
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
        seen.assign(float(1).sub(through));
    });
    return { light, alpha: seen, depth: depth.div(max(seen, 1e-4)), ...(looks ? { steps: looks } : {}) };
}

// --- The painting of far clouds ----------------------------------------------------------------

/** The painting's sphere from the centre, in radii: 3.6 km up, among the heaps. */
const paintRadius = 1 + 3600 / radius;
/** A texel of the weather map on the ground, in metres, and the coarsest level read: beyond it a face's margin would show. */
const mapTexel = Math.PI * radius / (2 * faceSize);
const coarsestLevel = 2;
/** The painting's finer octaves: repeats of the weather's noise per radius, and how much each adds to the cover. */
const paintOctaves = [
    { frequency: 47, weight: 0.075 },
    { frequency: 131, weight: 0.05 },
    { frequency: 367, weight: 0.03 },
];

/** The painted clouds on a view ray from the camera: their light before the air in front, premultiplied by alpha, and how far they are, in radii. */
export interface CloudPainting {
    light: Vec3;
    alpha: Float;
    depth: Float;
}

/**
 * The far clouds on a view ray, painted where it meets their sphere, from 30 km and no farther
 * than tMax (radii): eye is the camera relative to the planet's centre in radii, sun the unit
 * direction to the sun, sunlight what reaches a point through the air.
 */
export function farClouds(eye: Vec3, direction: Vec3, tMax: Float, sun: Vec3, sunlight: (point: Vec3) => Vec3): CloudPainting
{
    const light = vec3(0).toVar();
    const alpha = float(0).toVar();
    const b = eye.dot(direction);
    // As for the volume's span: from far out the ray's closest distance to the centre, not b².
    const closest = eye.cross(direction).length();
    const disc = eye.dot(eye).greaterThan(4).select(float(paintRadius).sub(closest).mul(closest.add(paintRadius)), b.mul(b).sub(paintOffset));
    const root = sqrt(max(disc, 0));
    // From above the near side of the sphere, from below the far one.
    const under = paintOffset.lessThan(0);
    const t = under.select(b.negate().add(root), b.negate().sub(root)).toVar();
    If(disc.greaterThan(0).and(t.greaterThan(fadeFrom)).and(t.lessThan(tMax)), () =>
    {
        const point = eye.add(direction.mul(t)).toVar();
        const up = point.normalize().toVar();
        const slant = max(abs(direction.dot(up)), 0.2).toVar();
        // What a pixel covers of the sphere, in metres: nothing finer is painted.
        const footprint = t.mul(pixelAngle).mul(radius).div(slant).toVar();
        const level = clamp(footprint.div(mapTexel).log2(), 0, coarsestLevel).toVar();
        const read = (at: Vec3): { cover: Float; tall: Float } =>
        {
            const stored = texture(weatherMap.texture, mapSpot(at)).level(level).toVar();
            return { cover: stored.x.sub(0.5).div(coverScale).add(spread), tall: stored.z.sub(stored.y) };
        };
        const here = read(point);
        // The finer octaves, bent by a broader one so none shows its repeat, each gone before it is finer than a pixel.
        const drifted = point.add(vec3(blown, 0, blown.mul(-0.4)));
        const bent = drifted.add(sample(drifted, 19).gba.sub(0.5).mul(0.006)).toVar();
        const fine = float(0).toVar();
        for (const [o, { frequency, weight }] of paintOctaves.entries())
        {
            const cell = radius / frequency / 6;
            const shown = float(1).sub(smoothstep(cell * 0.4, cell * 1.2, footprint));
            const at = o === 0 ? bent : (o === 1 ? bent.zxy : bent.yzx);
            fine.addAssign(sample(at, frequency).x.sub(0.5).mul(shown).mul(weight * 2));
        }
        // Open sea between the weather from far out; where the volume takes over, as much cloud as it has.
        const farness = smoothstep(fadeTo, 400_000 / radius, t);
        const edge = mix(float(0.035), float(0.065), farness);
        const cover = here.cover.add(fine);
        const cloud = smoothstep(edge, edge.add(mix(float(0.06), float(0.1), farness)), cover).toVar();
        const thick = smoothstep(0.05, 0.4, here.tall).mul(0.6).add(smoothstep(0.1, 0.35, cover).mul(0.4)).toVar();

        // Made-up light. One more look at the map towards the sun: where the cloud rises that way, this place is on its far side.
        const mu = up.dot(sun).toVar();
        const low = float(1).sub(smoothstep(0, 0.35, mu)).toVar();
        const flat = sun.sub(up.mul(mu));
        const sunward = read(point.add(flat.div(max(flat.length(), 1e-3)).mul(max(footprint.mul(2), 3000).div(radius))));
        const heightOf = (place: { cover: Float; tall: Float }): Float => smoothstep(0, 0.3, place.cover).mul(0.5).add(place.tall);
        const rising = heightOf(sunward).sub(heightOf(here));
        const shade = clamp(rising.mul(mix(float(1.6), float(3.5), low)), -0.2, 0.55);
        // Puffs of the finer octaves stand a little brighter than the gaps between them.
        const puff = fine.mul(2.4);
        const top = mix(float(0.8), float(1.04), thick).sub(shade).add(puff);
        // From below a thick cloud is a grey base.
        const bottom = mix(float(0.85), float(0.42), thick);
        // White under a high sun, whatever the air made of the sunlight; warm as the sun goes down.
        const sunlit = sunlight(point).toVar();
        const whitened = mix(sunlit, vec3(max(sunlit.x, max(sunlit.y, sunlit.z))), smoothstep(0.1, 0.5, mu).mul(0.7));
        const reaching = whitened.mul(mix(vec3(1), goldColour, low.mul(smoothstep(-0.1, 0.1, mu)).mul(0.35))).toVar();
        const ambient = shadeColour.mul(reaching.dot(vec3(0.3, 0.5, 0.2)).mul(0.22).add(0.004));
        // Where the volume takes over it is dimmer than the painting; the painting comes down to it.
        const matched = mix(float(0.82), float(1), smoothstep(fadeTo, 150_000 / radius, t));
        const lit = reaching.mul(under.select(bottom, top)).add(ambient).mul(cloudColour).mul(matched);
        // Thin cloud is clear rather than grey: its alpha falls off faster than its light.
        const depth = cloud.mul(cloud).mul(thick.mul(5).add(2.5)).div(max(slant, 0.3));
        // Ground that rises through the sphere comes out of the cloud softly.
        const clearOf = smoothstep(0, 500, tMax.sub(t).mul(slant).mul(radius));
        alpha.assign(float(1).sub(exp(depth.negate())).mul(smoothstep(fadeFrom, fadeTo, t)).mul(clearOf));
        light.assign(lit.mul(alpha));
    });
    return { light, alpha, depth: t };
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

/**
 * Updates the clouds' uniforms for the camera's offset from the home planet's centre and the
 * ground's height above the radius under it (metres); once per frame.
 */
export function updateClouds(x: number, y: number, z: number, ground: number): void
{
    const cloudTime = clock.play * timeLapse;
    blown.value = cloudTime * wind / radius;
    // Wrapped by 20 km, a whole number of periods of the shape (5 km), the detail (2 km) and the wisps (2 km / 4.3), so the offsets keep their precision and never jump.
    const wrap = (metres: number): number => (metres % slideWrap) / radius;
    const shapeWay = cloudTime * wind * churn.ahead[0];
    const detailWay = cloudTime * wind * (churn.ahead[1] - churn.ahead[0]);
    const shapeSide = cloudTime * churn.side[0];
    const detailSide = cloudTime * churn.side[1];
    liftClouds(cloudTime, x, y, z);
    shapeSlid.value.set(
        wrap(windWay[0] * shapeWay + shapeSideWay[0] * shapeSide + shapeLift[0]),
        wrap(windWay[1] * shapeWay + shapeSideWay[1] * shapeSide + shapeLift[1]),
        wrap(windWay[2] * shapeWay + shapeSideWay[2] * shapeSide + shapeLift[2]));
    detailSlid.value.set(
        wrap(windWay[0] * detailWay + detailSideWay[0] * detailSide + detailLift[0]),
        wrap(windWay[1] * detailWay + detailSideWay[1] * detailSide + detailLift[1]),
        wrap(windWay[2] * detailWay + detailSideWay[2] * detailSide + detailLift[2]));
    shapeRisen.value = cloudTime * churn.rise[0] / radius;
    detailRisen.value = cloudTime * (churn.rise[1] - churn.rise[0]) / radius;
    pixelAngle.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(canvas.height, 1);
    // (r - R)(r + R) rather than r² - R², so the camera's height survives the subtraction.
    const r = Math.hypot(x, y, z) / radius;
    shellOffsets.value.set((r - floorRadius) * (r + floorRadius), (r - ceilingRadius) * (r + ceilingRadius));
    paintOffset.value = (r - paintRadius) * (r + paintRadius);
    // Clear to 300 m over the ground under the camera, and less the higher the camera is over it.
    const above = (r - 1) * radius - ground;
    clearedTo.value = ground + 300 - 1.5 * Math.max(above - 200, 0);
}

/** The `mix` churn's rise, in metres, for the shape and the detail through it: sample offsets against the camera's up, so the billows rise wherever the camera is. */
const shapeLift: [number, number, number] = [0, 0, 0];
const detailLift: [number, number, number] = [0, 0, 0];
let liftedAt = Number.NaN;

/**
 * Moves the `mix` churn's rise on by the cloud clock's step, along the camera's up at the time, so
 * it never scales the noise. After a jump of the clock (or at the start) it is set from the clock
 * alone, so a fixed pose and clock always show the same clouds.
 */
function liftClouds(cloudTime: number, x: number, y: number, z: number): void
{
    const length = Math.hypot(x, y, z) || 1;
    const step = cloudTime - liftedAt;
    const jumped = !(step >= 0 && step < 5);
    const move = (lift: [number, number, number], speed: number): void =>
    {
        const by = jumped ? cloudTime : step;
        lift[0] = ((jumped ? 0 : lift[0]) - x / length * speed * by) % slideWrap;
        lift[1] = ((jumped ? 0 : lift[1]) - y / length * speed * by) % slideWrap;
        lift[2] = ((jumped ? 0 : lift[2]) - z / length * speed * by) % slideWrap;
    };
    move(shapeLift, churn.lift[0]);
    move(detailLift, churn.lift[1] - churn.lift[0]);
    liftedAt = cloudTime;
}

/** How far the wind has blown the clouds, in metres; the weather map is redrawn as it grows. */
export function cloudsBlown(): number
{
    return blown.value * radius;
}

/** How far the clouds' shapes move for each metre the wind blows, along each world axis, as `densityAt` drifts and slides its shape noise: what the history follows. */
export const cloudDrift = [
    -windWay[0] * (1 + churn.ahead[0]) - shapeSideWay[0] * churn.side[0] / wind,
    -windWay[1] * (1 + churn.ahead[0]) - shapeSideWay[1] * churn.side[0] / wind,
    -windWay[2] * (1 + churn.ahead[0]) - shapeSideWay[2] * churn.side[0] / wind,
] as const;
