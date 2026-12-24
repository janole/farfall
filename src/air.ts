import { abs, asin, atan, Break, clamp, cos, exp, float, floor, Fn, If, Loop, max, min, mix, renderGroup, sign, sin, smoothstep, sqrt, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Node, Texture } from "three/webgpu";
import { HalfFloatType, MathUtils, NodeMaterial, QuadMesh, RenderTarget, Vector2, Vector3 } from "three/webgpu";

import { drawQuad, twoOutputs } from "./renderer.ts";
import type { Atmosphere } from "./system.ts";

// The air of one body, worked out into lookup tables after Hillaire 2020 ("A Scalable and Production
// Ready Sky and Atmosphere Rendering Technique"), so the sky, the haze over the ground and the air
// in front of the clouds all read the same light. All are drawn by screen quads: WebGL 2 has no
// compute shaders.
//
// - Sunlight (256x64): the share of sunlight that reaches a height, by the sun's height over that
//   point's horizon. Below the horizon the light goes on through air as dense as at the ground, so
//   it fades out red over a few degrees, standing in for the twilight that air bending light gives.
// - Glow (32x32): the light scattered more than once at a height, by the sun's height, as if it went
//   round evenly: each further order is the same share of the one before, so they sum in one go.
// - View (256x512, two textures): what the camera sees, redrawn every frame. It is the paper's
//   sky-view table with distance added: 32 slices, each 32 bearings from the sun by 128 heights, half
//   of them below the horizon and half above, both bunched towards it. Slice k holds the light
//   scattered towards the camera from the first k steps of the ray, the last one the whole ray, to
//   the ground's sphere or out of the air: the sky. The steps bunch up at the camera, so near ground
//   gets the little haze it should; from outside the air, round the ray's lowest point, where the
//   air is densest. In the thin upper half of the air they move from one to the other, so nothing
//   jumps as the camera leaves it.
//
// The paper's aerial perspective is a grid over the screen. Here the camera may be 2 m or
// millions of km up, and from space the air is a thin line a screen grid would miss; a table laid
// out round the horizon fits it at any height, and the sky is its last slice, so sky and ground
// can't disagree along the planet's edge. The haze's sharp forward glow round the sun is left
// out of the table and added per pixel, so the table can stay coarse.
//
// Lengths are in units of the body's radius. The first two tables change only with the body.

type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;
type Vec4 = Node<"vec4">;
type Float = Node<"float">;

// --- The body's air and the camera -------------------------------------------------------------

// In the render group, so a change reaches every material at the next render, not only moved objects.
const top = uniform(1.1).setGroup(renderGroup);
/** The sphere view rays end at: at or below the body's lowest ground, so no ground lies beyond the table. */
const floorRadius = uniform(1).setGroup(renderGroup);
/** The scale heights of the gas and of the haze or dust. */
const scaleHeights = uniform(new Vector2(1, 1)).setGroup(renderGroup);
/** What the scale heights leave of each at the air's top, taken off everywhere so the air has no edge. */
const thinnest = uniform(new Vector2()).setGroup(renderGroup);
const rayleigh = uniform(new Vector3()).setGroup(renderGroup);
/** What the gas takes out of a ray per radius: what it scatters plus what its ozone absorbs. */
const gasExtinction = uniform(new Vector3()).setGroup(renderGroup);
const mie = uniform(new Vector3()).setGroup(renderGroup);
/** What the haze or dust takes out of a ray per radius: what it scatters plus what it absorbs. */
const mieExtinction = uniform(new Vector3()).setGroup(renderGroup);
const mieShape = uniform(new Vector3()).setGroup(renderGroup);
const sunPower = uniform(8).setGroup(renderGroup);
const glow = uniform(1).setGroup(renderGroup);

/** The camera relative to the body's centre. */
const eyeAt = uniform(new Vector3(0, 2, 0)).setGroup(renderGroup);
/** The camera's distance from the centre, and its square minus the floor's, worked out in 64 bits. */
const eyeRadius = uniform(2).setGroup(renderGroup);
const eyeOffset = uniform(3).setGroup(renderGroup);
/** How far below level the camera's horizon is, in radians. */
const eyeDip = uniform(1).setGroup(renderGroup);
/** Where a view ray's steps are finest: 0 at the camera, 1 at the ray's lowest point. */
const eyeAloft = uniform(1).setGroup(renderGroup);
const eyeUp = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
const sunDirection = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
/** The level direction towards the sun at the camera, and the one across it. */
const sunward = uniform(new Vector3(1, 0, 0)).setGroup(renderGroup);
const across = uniform(new Vector3(0, 0, 1)).setGroup(renderGroup);

/** How dense the gas (x) and the haze or dust (y) are at a height, 1 at the radius and below, 0 at the air's top. */
function density(height: Float): Vec2
{
    return max(exp(max(height, 0).negate().div(scaleHeights)).sub(thinnest), 0).div(float(1).sub(thinnest));
}

function extinction(amount: Vec2): Vec3
{
    return gasExtinction.mul(amount.x).add(mieExtinction.mul(amount.y));
}

// --- Steps along a ray -------------------------------------------------------------------------

/**
 * A stretch of a ray in steps that grow with the square of their count from its finest place.
 * Places along a ray are measured from where it passes the centre closest.
 */
interface Stretch {
    finest: Float;
    from: Float;
    to: Float;
}

/** A stretch with its finest steps at the ray's lowest point, or at a given place. */
function stretch(start: Float, end: Float, at: Float = clamp(0, start, end)): Stretch
{
    const finest = at.toVar();
    return { finest, from: sqrt(max(finest.sub(start), 0)).negate().toVar(), to: sqrt(max(end.sub(finest), 0)).toVar() };
}

/** The place a share (0 to 1) of the way through a stretch's steps. */
function placeAt({ finest, from, to }: Stretch, share: Float): Float
{
    const u = mix(from, to, share).toVar();
    return finest.add(u.mul(abs(u)));
}

/** The middle of a step of a stretch and its length; share is how far through the steps its middle is. */
function stepAt({ finest, from, to }: Stretch, share: Float, steps: number): { at: Float; length: Float }
{
    const u = mix(from, to, share).toVar();
    return { at: finest.add(u.mul(abs(u))), length: abs(u).mul(to.sub(from)).mul(2 / steps) };
}

/** How far through a stretch's steps a place is, 0 to 1. */
function shareAt({ finest, from, to }: Stretch, at: Float): Float
{
    const off = at.sub(finest);
    return clamp(sign(off).mul(sqrt(abs(off))).sub(from).div(max(to.sub(from), 1e-9)), 0, 1);
}

// --- The tables --------------------------------------------------------------------------------

/** A table's first texel holds its axis's 0 and the last its 1. */
function texelOf(share: Float, size: number): Float
{
    return clamp(share, 0, 1).mul(size - 1).add(0.5);
}

const sunTable = { width: 256, height: 64 };
const glowTable = { width: 32, height: 32 };
/** The part of the sunlight table's width for the sun below the horizon, and how far below it reaches, as a difference of sines (about 7 degrees). */
const duskPart = 0.3;
const duskDepth = 0.12;

const sunTarget = new RenderTarget(sunTable.width, sunTable.height, { type: HalfFloatType, depthBuffer: false });
const glowTarget = new RenderTarget(glowTable.width, glowTable.height, { type: HalfFloatType, depthBuffer: false });

/** The sine of the horizon's height at a height above the radius: 0 at the ground, negative above. */
function horizonSine(height: Float): Float
{
    return sqrt(height.mul(height.add(2))).div(height.add(1)).negate();
}

/** Heights in the tables are bunched towards the ground. */
function heightShare(height: Float): Float
{
    return sqrt(clamp(height.div(top.sub(1)), 0, 1));
}

/** The share of sunlight that reaches a distance from the centre, where the sun's height has this sine. */
function sunlightAt(radius: Float, sine: Float): Vec3
{
    const height = clamp(radius.sub(1), 0, top.sub(1));
    const horizon = horizonSine(height);
    const over = sine.sub(horizon);
    const x = over.greaterThan(0).select(sqrt(max(over, 0).div(float(1).sub(horizon))).mul(1 - duskPart).add(duskPart), float(1).sub(sqrt(max(over.negate(), 0).div(duskDepth))).mul(duskPart));
    // An explicit level, so the lookup is allowed inside loops and branches.
    return texture(sunTarget.texture, vec2(texelOf(x, sunTable.width).div(sunTable.width), texelOf(heightShare(height), sunTable.height).div(sunTable.height))).level(float(0)).rgb;
}

const sunPicture = Fn(() =>
{
    const share = floor(uv().mul(vec2(sunTable.width, sunTable.height))).div(vec2(sunTable.width - 1, sunTable.height - 1));
    const height = share.y.mul(share.y).mul(top.sub(1));
    const radius = height.add(1);
    const horizon = horizonSine(height);
    const day = share.x.sub(duskPart).div(1 - duskPart);
    const dusk = float(1).sub(share.x.div(duskPart));
    const over = day.greaterThan(0).select(day.mul(day).mul(float(1).sub(horizon)), dusk.mul(dusk).mul(-duskDepth));
    const sine = clamp(horizon.add(over), -1, 1);
    const along = radius.mul(sine);
    const closest2 = radius.mul(radius).mul(float(1).sub(sine.mul(sine)));
    const path = stretch(along, sqrt(max(top.mul(top).sub(closest2), 0)));
    const amount = vec2(0).toVar();
    const steps = 64;
    Loop(steps, ({ i }) =>
    {
        const { at, length } = stepAt(path, float(i).add(0.5).div(steps), steps);
        amount.addAssign(density(sqrt(closest2.add(at.mul(at))).sub(1)).mul(length));
    });
    return vec4(exp(extinction(amount).negate()).mul(smoothstep(-duskDepth, 0, over)), 1);
})();

/** The light scattered more than once at a distance from the centre, per unit of sunlight and of what scatters it there. */
function glowAt(radius: Float, sine: Float): Vec3
{
    const at = vec2(texelOf(sine.mul(0.5).add(0.5), glowTable.width).div(glowTable.width), texelOf(heightShare(radius.sub(1)), glowTable.height).div(glowTable.height));
    return texture(glowTarget.texture, at).level(float(0)).rgb;
}

/** The light the ground throws back, as a share of what falls on it. */
const groundAlbedo = 0.25;

const glowPicture = Fn(() =>
{
    const share = floor(uv().mul(vec2(glowTable.width, glowTable.height))).div(vec2(glowTable.width - 1, glowTable.height - 1));
    const sunSine = share.x.mul(2).sub(1);
    const sunLevel = sqrt(max(float(1).sub(sunSine.mul(sunSine)), 0));
    const radius = max(share.y.mul(share.y).mul(top.sub(1)), 1e-5).add(1);
    const second = vec3(0).toVar();
    const again = vec3(0).toVar();
    const rings = 8;
    const steps = 20;
    Loop(rings * rings, ({ i }) =>
    {
        // Directions spread evenly over the sphere: rings of equal height, each turned a little further.
        const ring = floor(float(i).div(rings));
        const sine = ring.add(0.5).mul(2 / rings).sub(1).toVar();
        const turn = float(i).sub(ring.mul(rings)).add(0.5).add(ring.mul(0.37)).mul(2 * Math.PI / rings);
        const towardsSun = sine.mul(sunSine).add(sqrt(float(1).sub(sine.mul(sine))).mul(cos(turn)).mul(sunLevel)).toVar();
        const along = radius.mul(sine).toVar();
        const closest2 = radius.mul(radius).mul(float(1).sub(sine.mul(sine))).toVar();
        const hits = along.lessThan(0).and(closest2.lessThan(1));
        const end = hits.select(sqrt(max(float(1).sub(closest2), 0)).negate(), sqrt(max(top.mul(top).sub(closest2), 0))).toVar();
        const path = stretch(along, end);
        const through = vec3(1).toVar();
        const sunAt = (at: Float, distance: Float): Float => radius.mul(sunSine).add(at.sub(along).mul(towardsSun)).div(distance);
        // The inner count hides the outer one, so what comes from that is held in variables above.
        Loop(steps, ({ i: j }) =>
        {
            const { at, length } = stepAt(path, float(j).add(0.5).div(steps), steps);
            const distance = sqrt(closest2.add(at.mul(at))).toVar();
            const amount = density(distance.sub(1)).mul(length).toVar();
            const scattered = rayleigh.mul(amount.x).add(mie.mul(amount.y));
            const lost = max(extinction(amount), 1e-9).toVar();
            const kept = exp(lost.negate()).toVar();
            const seen = scattered.mul(float(1).sub(kept)).div(lost).mul(through).toVar();
            second.addAssign(seen.mul(sunlightAt(distance, sunAt(at, distance))).div(4 * Math.PI));
            again.addAssign(seen);
            through.mulAssign(kept);
        });
        If(hits, () =>
        {
            const height = sunAt(end, float(1)).toVar();
            second.addAssign(through.mul(sunlightAt(float(1), height)).mul(max(height, 0)).mul(groundAlbedo / Math.PI));
        });
    });
    const count = rings * rings;
    return vec4(second.div(count).div(float(1).sub(again.div(count))), 1);
})();

/** The view table's slices by distance, laid out in columns and rows, and each one's bearings and heights (per half). */
const slices = 32;
const columns = 8;
const bearings = 32;
const heights = 64;
const viewTable = { width: columns * bearings, height: slices / columns * heights * 2 };
const viewSize = vec2(viewTable.width, viewTable.height);
const viewTarget = new RenderTarget(viewTable.width, viewTable.height, { count: 2, type: HalfFloatType, depthBuffer: false });

function rayleighPhase(cosine: Float): Float
{
    return cosine.mul(cosine).add(1).mul(3 / (16 * Math.PI));
}

/** A ray from the camera by where it passes the centre closest: the camera's place along it, its closest distance, and the half-chord through the floor, if it hits it. */
interface Ray {
    along: Float;
    closest: Float;
    hits: Node<"bool">;
    chord: Float;
}

/** The part of a ray inside the air and in front of the floor. */
function airStretch({ along, closest, hits, chord }: Ray): Stretch
{
    const reach = sqrt(max(top.sub(closest).mul(top.add(closest)), 0)).toVar();
    const start = max(along, reach.negate()).toVar();
    const end = max(hits.select(chord.negate(), reach), start).toVar();
    return stretch(start, end, mix(start, clamp(0, start, end), eyeAloft));
}

// Each slice's texel is a ray from the camera, followed for as many steps as the slice's number.
const viewPicture = (): Node => twoOutputs(second =>
{
    const pixel = floor(uv().mul(viewSize));
    const tile = floor(pixel.div(vec2(bearings, heights * 2)));
    const inTile = pixel.sub(tile.mul(vec2(bearings, heights * 2)));
    const steps = tile.x.add(tile.y.mul(columns));
    const hits = inTile.y.lessThan(heights);
    const y = hits.select(inTile.y, inTile.y.sub(heights)).div(heights - 1);
    const bearing = inTile.x.div(bearings - 1).mul(Math.PI);

    // The inverse of viewHeight below.
    const incidence = y.pow(1.5).mul(Math.PI / 2);
    const rise = y.mul(y).mul(eyeDip.add(Math.PI / 2)).sub(eyeDip);
    const inside = eyeRadius.lessThan(top);
    const passing = mix(floorRadius, top, y.mul(y));
    const closest = hits.select(cos(incidence).mul(floorRadius), inside.select(cos(rise).mul(eyeRadius), passing)).toVar();
    const chord = sin(incidence).mul(floorRadius);
    const along = hits.select(sqrt(eyeOffset.add(chord.mul(chord))).negate(), inside.select(sin(rise).mul(eyeRadius), sqrt(max(eyeRadius.sub(closest).mul(eyeRadius.add(closest)), 0)).negate())).toVar();
    const path = airStretch({ along, closest, hits, chord });

    const sunSine = eyeUp.dot(sunDirection);
    const sunLevel = sunward.dot(sunDirection);
    const towardsSun = along.mul(sunSine).add(closest.mul(sunLevel).mul(cos(bearing))).div(eyeRadius).toVar();
    const closestSun = eyeRadius.mul(sunSine).sub(along.mul(towardsSun)).toVar();
    const phase = rayleighPhase(towardsSun).toVar();
    const total = vec2(0).toVar();
    const through = vec3(1).toVar();
    const gasLight = vec3(0).toVar();
    const hazeLight = vec3(0).toVar();
    Loop(slices - 1, ({ i }) =>
    {
        If(float(i).greaterThanEqual(steps), () =>
        {
            Break();
        });
        const { at, length } = stepAt(path, float(i).add(0.5).div(slices - 1), slices - 1);
        const distance = sqrt(closest.mul(closest).add(at.mul(at))).toVar();
        const amount = density(distance.sub(1)).mul(length).toVar();
        const sine = closestSun.add(at.mul(towardsSun)).div(distance).toVar();
        const lost = max(extinction(amount), 1e-9).toVar();
        const kept = exp(lost.negate()).toVar();
        // The step's air dims its own light too.
        const seen = through.mul(float(1).sub(kept)).div(lost).toVar();
        const sunlit = seen.mul(sunlightAt(distance, sine)).toVar();
        const scatters = rayleigh.mul(amount.x).toVar();
        gasLight.addAssign(sunlit.mul(scatters).mul(phase).add(seen.mul(glowAt(distance, sine)).mul(glow).mul(scatters.add(mie.mul(amount.y)))));
        hazeLight.addAssign(sunlit.mul(amount.y));
        total.addAssign(amount);
        through.mulAssign(kept);
    });
    second.assign(vec4(hazeLight, total.y));
    return vec4(gasLight, total.x);
});

/** Where a ray from the camera is in a slice of the view table, 0 at the horizon to 1 straight down or up (or at the air's edge, from outside it). */
function viewHeight({ along, closest, hits, chord }: Ray): Float
{
    const below = asin(clamp(chord.div(floorRadius), 0, 1)).mul(2 / Math.PI).pow(2 / 3);
    const rise = asin(clamp(along.div(eyeRadius), -1, 1)).add(eyeDip).div(eyeDip.add(Math.PI / 2));
    // From outside, a ray that leads away from the body meets no air, like one past the air's edge.
    const passing = along.lessThan(0).select(closest.sub(floorRadius).div(top.sub(floorRadius)), 1);
    return hits.select(below, sqrt(clamp(eyeRadius.lessThan(top).select(rise, passing), 0, 1)));
}

function rayOf(direction: Vec3): Ray
{
    const along = eyeAt.dot(direction).toVar();
    const closest = eyeAt.cross(direction).length().toVar();
    // Near the ground the offset keeps the camera's height; far out the cross product keeps the miss distance.
    const inner = eyeRadius.lessThan(2).select(along.mul(along).sub(eyeOffset), floorRadius.sub(closest).mul(floorRadius.add(closest))).toVar();
    return { along, closest, hits: along.lessThan(0).and(inner.greaterThan(0)), chord: sqrt(max(inner, 0)).toVar() };
}

/** Light scattered towards the camera along part of a view ray, and the share of light from beyond that gets through. */
export interface Scattered {
    light: Vec3;
    through: Vec3;
}

/** Light scattered towards the eye, squeezed into 0-1. */
export function exposed(light: Vec3): Vec3
{
    return vec3(1).sub(exp(light.negate()));
}

/** The air between the camera and a distance (radii) along a view ray, or along all of it when left out. */
export function airTo(direction: Vec3, distance?: Float): Scattered
{
    const ray = rayOf(direction);
    const y = texelOf(viewHeight(ray), heights).add(ray.hits.select(0, heights));
    const bearing = atan(abs(direction.dot(across)), direction.dot(sunward)).div(Math.PI);
    const inTile = vec2(texelOf(bearing, bearings), y).toVar();
    const path = distance ? airStretch(ray) : null;
    const place = distance ? distance.add(ray.along).toVar() : float(0);
    const slice = (path ? shareAt(path, place).mul(slices - 1) : float(slices - 1)).toVar();
    const read = (index: Float): { gas: Vec4; haze: Vec4 } =>
    {
        const row = floor(index.div(columns));
        const at = vec2(index.sub(row.mul(columns)), row).mul(vec2(bearings, heights * 2)).add(inTile).div(viewSize);
        const [gas, haze] = viewTarget.textures as [Texture, Texture];
        return { gas: texture(gas, at).level(float(0)), haze: texture(haze, at).level(float(0)) };
    };
    const nearer = min(floor(slice), slices - 2).toVar();
    const far = read(distance ? nearer.add(1) : slice);
    const near = distance ? read(nearer) : far;
    // Blended by distance, not by step count: the light grows with distance, and the steps don't.
    const nearEdge = path ? placeAt(path, nearer.div(slices - 1)).toVar() : float(0);
    const part = path ? clamp(place.sub(nearEdge).div(max(placeAt(path, nearer.add(1).div(slices - 1)).sub(nearEdge), 1e-12)), 0, 1) : float(1);
    const gas = (distance ? mix(near.gas, far.gas, part) : far.gas).toVar();
    const haze = (distance ? mix(near.haze, far.haze, part) : far.haze).toVar();
    const cosine = direction.dot(sunDirection);
    // Cornette-Shanks per channel, so dust can throw one colour further forward than another.
    const g2 = mieShape.mul(mieShape);
    const phase = vec3(1).sub(g2).mul(3 / (8 * Math.PI)).div(g2.add(2)).mul(cosine.mul(cosine).add(1)).div(max(g2.add(1).sub(mieShape.mul(cosine.mul(2))), 1e-4).pow(1.5));
    return { light: gas.rgb.add(haze.rgb.mul(phase).mul(mie)).mul(sunPower), through: exp(extinction(vec2(gas.a, haze.a)).negate()) };
}

/** The share of sunlight that reaches a point (radii from the centre) through the air. */
export function sunReaching(point: Vec3): Vec3
{
    const distance = point.length();
    return sunlightAt(distance, point.dot(sunDirection).div(distance));
}

// --- Drawing the tables ------------------------------------------------------------------------

function tableQuad(picture: Node): QuadMesh
{
    const material = new NodeMaterial();
    material.fragmentNode = picture;
    return new QuadMesh(material);
}

const quads = { sun: tableQuad(sunPicture), glow: tableQuad(glowPicture), view: tableQuad(viewPicture()) };
/** Whether the body's own tables have still to be drawn. */
let stale = true;

/** Loads a body's air: lengths go from metres to its radii. */
export function loadAir(air: Atmosphere, radius: number): void
{
    top.value = 1 + air.top / radius;
    floorRadius.value = 1 - air.lowest / radius;
    scaleHeights.value.set(air.rayleighHeight, air.mieHeight).divideScalar(radius);
    thinnest.value.set(Math.exp(-air.top / air.rayleighHeight), Math.exp(-air.top / air.mieHeight));
    rayleigh.value.set(...air.rayleigh).multiplyScalar(radius);
    gasExtinction.value.set(...air.ozone).multiplyScalar(radius).add(rayleigh.value);
    mie.value.set(...air.mie).multiplyScalar(radius);
    mieExtinction.value.set(...air.mieAbsorb).multiplyScalar(radius).add(mie.value);
    mieShape.value.set(...air.mieShape);
    sunPower.value = air.sunPower;
    glow.value = air.glow;
    stale = true;
}

/** Draws the tables for the camera's offset from the body's centre, in its radii, and the unit direction to the sun; once per frame. */
export function drawAir(x: number, y: number, z: number, sun: Vector3): void
{
    const low = floorRadius.value;
    const distance = Math.hypot(x, y, z);
    // A hair above the floor at least, so there is a horizon.
    const radius = Math.max(distance, low + 1e-6);
    eyeAt.value.set(x, y, z);
    eyeRadius.value = radius;
    // (r - f)(r + f) rather than r² - f², so the camera's height survives the subtraction.
    eyeOffset.value = (radius - low) * (radius + low);
    eyeDip.value = Math.atan2(Math.sqrt(eyeOffset.value), low);
    eyeAloft.value = MathUtils.smoothstep((radius - 1) / (top.value - 1), 0.5, 1);
    eyeUp.value.set(x, y, z).divideScalar(distance);
    sunDirection.value.copy(sun);
    sunward.value.copy(sun).addScaledVector(eyeUp.value, -sun.dot(eyeUp.value));
    // With the sun straight overhead every bearing is alike.
    if (sunward.value.lengthSq() < 1e-8) {sunward.value.set(Math.abs(eyeUp.value.x) < 0.9 ? 1 : 0, 0, 1).cross(eyeUp.value);}
    sunward.value.normalize();
    across.value.crossVectors(eyeUp.value, sunward.value);
    if (stale)
    {
        drawQuad(quads.sun, sunTarget);
        drawQuad(quads.glow, glowTarget);
        stale = false;
    }
    drawQuad(quads.view, viewTarget);
}
