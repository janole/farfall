import { abs, clamp, float, floor, Fn, fract, If, luminance, max, min, mix, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Node, QuadMesh, RenderTarget, Texture } from "three/webgpu";
import { HalfFloatType, Matrix3, Matrix4, RenderTarget as Target, Vector2, Vector3 } from "three/webgpu";

import type { CloudAir, CloudDebug, CloudLayer, CloudPasses } from "./cloud-layer.ts";
import type { CloudProbe, CloudSight } from "./clouds.ts";
import { cloudBody, cloudDrift, cloudFloor, cloudProbe, cloudsAlong, cloudsBlown, cloudShadow, cloudSpan, farClouds, mostSteps, setCloudBody, updateClouds, weatherMap, weatherPicture } from "./clouds.ts";
import { eye } from "./origin.ts";
import { camera, depthReversed, drawQuad, screenQuad, twoOutputs } from "./renderer.ts";
import type { Planet } from "./system.ts";
import { home, relative } from "./system.ts";

// The game's clouds behind the seam of src/cloud-layer.ts (`volumeClouds`), and their passes. The
// clouds are not part of the scene: the scene is drawn into a target of its own (src/frame.ts), and
// three screen passes lay the clouds over it. Before them one face of the
// clouds' weather map (src/clouds.ts) is redrawn, as the wind moves the weather.
//
// - March: a target a quarter of the canvas each way. Each of its pixels stands for a 2x2 block of
//   the history's pixels and marches one of the four per frame, in a fixed order, up to the scene's
//   depth there, so mountains cut the clouds. It writes the clouds as seen through the air in front
//   of them, their alpha, their mean distance and how much of the cloud layer the scene left open.
// - History: a target half the canvas each way, so a sixteenth of the canvas's pixels are marched
//   per frame. A pixel marched this frame is blended with what it held; every other pixel takes
//   last frame's history where the clouds it shows were then: their mean distance along the ray is
//   moved by the camera's move in the world since, worked out in 64 bits, less the clouds' own move
//   with the wind, and projected with last frame's camera. While the picture moves the history is
//   clamped to what the marched pixels round it show now, so it cannot trail; where it left the
//   screen, or the scene in front changed, the marched pixels round it stand in until its own turn
//   comes.
// - Composite: at the canvas's size, the history's four nearest pixels weighted by how alike the
//   scene's depth is, so cloud edges against mountains stay sharp, over the scene. Under them,
//   straight onto the scene, goes the painting of the far clouds, worked out for every pixel of
//   the canvas each frame: it has no history, so it is as sharp in motion as at rest.
//
// The history starts afresh on a jump, a turn or a move too large for it, a new size or view.

type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;
type Vec4 = Node<"vec4">;
type Float = Node<"float">;

/** The order the pixels of a 2x2 block are marched in. */
const order = [[0, 0], [1, 1], [1, 0], [0, 1]] as const;
/**
 * The least share a newly marched pixel takes over what the history held for it, in a still picture
 * and a moving one: a still one averages many marches, each jittered differently, so its grain
 * settles; a moving one must not blur.
 */
const fresh = { still: 0.12, moving: 0.3 };
/** How much a history pixel's weight grows per frame it is kept, up to 1. */
const ageing = 0.125;
/** A turn between two frames beyond which the history starts afresh, as the cosine of its angle (25 degrees). */
const largestTurn = Math.cos(25 * Math.PI / 180);
/** The farthest mean distance stored, in km; a 16-bit float holds it. */
const farthest = 60_000;
const toKm = home.radius / 1000;

const fullSize = uniform(new Vector2(1, 1));
const historySize = uniform(new Vector2(1, 1));
const marchSize = uniform(new Vector2(1, 1));
/** Which pixel of each 2x2 block is marched this frame. */
const marchOffset = uniform(new Vector2());
/** Changes the march's jitter from frame to frame. */
const jitterShift = uniform(0);
/** Where in its history pixel a marched ray goes this round, from -0.5 to 0.5: still pictures average the rounds, which smooths hard cloud edges. */
const rayShift = uniform(new Vector2());
/** The tangent of half the view's angle, across and up. */
const tanHalf = uniform(new Vector2(1, 1));
/** The camera's rotation, from view to scene directions. */
const viewToScene = uniform(new Matrix3());
/** A depth-buffer value to a distance along the view axis: d / (depth * scale + bias). */
const depthToDistance = uniform(new Vector3(1, 1, 0));
/** Last frame's projection times its view rotation. */
const previousClip = uniform(new Matrix4());
/** How far the camera has moved since last frame relative to the clouds, which the wind moves too, in metres. */
const eyeMove = uniform(new Vector3());
/** 0 for the frame after a reset, when there is no history to read. */
const historyOn = uniform(0);

function makeTarget(): RenderTarget
{
    return new Target(1, 1, { count: 2, type: HalfFloatType, depthBuffer: false });
}

const marchTarget = makeTarget();
const histories = [makeTarget(), makeTarget()] as const;

function textureOf(target: RenderTarget, index: number): Texture
{
    const found = target.textures[index];
    if (!found) {throw new Error("A cloud target lacks a texture.");}
    return found;
}

// The scene's target comes with the passes; until then the march's textures stand in for its own.
const sceneColour = texture(textureOf(marchTarget, 0));
const sceneDepth = texture(textureOf(marchTarget, 0));
const marchColour = texture(textureOf(marchTarget, 0));
const marchAux = texture(textureOf(marchTarget, 1));
// What the history pass reads, and what the composite reads; swapped every frame.
const pastColour = texture(textureOf(histories[0], 0));
const pastAux = texture(textureOf(histories[0], 1));
const nowColour = texture(textureOf(histories[1], 0));
const nowAux = texture(textureOf(histories[1], 1));

/** The view ray through a point of the screen (0-1 from the top left, as a screen quad's uv runs): its scene direction and its length per metre along the view axis. */
function rayAt(at: Vec2): { direction: Vec3; slant: Float }
{
    const inView = vec3(at.mul(2).sub(1).mul(tanHalf).mul(vec2(1, -1)), -1);
    const slant = inView.length();
    return { direction: viewToScene.mul(inView.div(slant)), slant };
}

/** The clouds along a ray from the camera up to tMax (radii) and what they look like through the air in front of them; jitter (0-1) places the march's steps. */
function cloudsSeen({ eye: from, sun, sunlight, seen }: CloudAir, direction: Vec3, tMax: Float, jitter: Float, probe: CloudProbe): { cloud: CloudSight; seen: Vec3 }
{
    const cloud = cloudsAlong(from, direction, tMax, sun, sunlight, jitter, probe);
    return { cloud, seen: seen(direction, cloud.depth, cloud.light, cloud.alpha) };
}

/** The painted far clouds on a ray from the camera up to tMax (radii), as seen through the air in front of them: their light premultiplied by their alpha, and the alpha. */
function farCloudsSeen({ eye: from, sun, sunlight, seen }: CloudAir, direction: Vec3, tMax: Float): Vec4
{
    const cloud = farClouds(from, direction, tMax, sun, sunlight);
    const result = vec4(0).toVar();
    // The air's tables are read only where there is cloud to see through it.
    If(cloud.alpha.greaterThan(0.002), () =>
    {
        result.assign(vec4(seen(direction, cloud.depth, cloud.light, cloud.alpha), cloud.alpha));
    });
    return result;
}

/** How far the scene is along a ray, in radii, from its depth-buffer value; never beyond the planet's sphere. */
function reachOf(air: CloudAir, depth: Float, direction: Vec3, slant: Float): Float
{
    const along = depthToDistance.x.div(max(depth.mul(depthToDistance.y).add(depthToDistance.z), 1e-30));
    return min(along.mul(slant).div(home.radius), air.reach(direction));
}

/** The share of a ray's stretch through the cloud layer that the scene leaves open: 0 with the scene in front of the layer, 1 behind it. */
function openOf(air: CloudAir, direction: Vec3, tMax: Float): Float
{
    const { start, end, any } = cloudSpan(air.eye, direction);
    return any.select(clamp(tMax.sub(start).div(max(end.sub(start), 1e-9)), 0, 1), 1);
}

/** The history pixel a march pixel marches this frame, and the scene's farthest depth-buffer value under it. */
const marchRay = (air: CloudAir): { pixel: Vec2; direction: Vec3; tMax: Float } =>
{
    const pixel = floor(uv().mul(marchSize)).mul(2).add(marchOffset);
    const { direction, slant } = rayAt(pixel.add(0.5).add(rayShift).mul(2).div(fullSize));
    return { pixel, direction, tMax: reachOf(air, farDepth(pixel), direction, slant) };
};

/** The farthest of the scene's four depth-buffer values under a history pixel. */
function farDepth(pixel: Vec2): Float
{
    const far = depthReversed() ? min : max;
    const at = (x: number, y: number): Float => sceneDepth.sample(min(pixel.mul(2).add(vec2(x, y)), fullSize.sub(0.5)).div(fullSize)).r;
    return far(far(at(0.5, 0.5), at(1.5, 0.5)), far(at(0.5, 1.5), at(1.5, 1.5)));
}

/**
 * The march: colour is the clouds as seen through the air in front, premultiplied, and their alpha;
 * aux is their mean distance in km, the open share of the layer, 0, and what a debug view counts.
 */
function march(air: CloudAir, mode: CloudDebug): Node
{
    return twoOutputs(side =>
    {
        const { pixel, direction, tMax } = marchRay(air);
        const shifted = pixel.add(jitterShift.mul(5.588_238));
        const jitter = fract(fract(shifted.x.mul(0.067_110_56).add(shifted.y.mul(0.005_837_15))).mul(52.982_918_9));
        const { cloud, seen } = cloudsSeen(air, direction, tMax, jitter, cloudProbe(mode));
        // Where there is no cloud to measure, the middle of the layer's stretch stands in for reprojecting.
        const { start, end, any } = cloudSpan(air.eye, direction);
        const empty = any.select(min(start.add(end).mul(0.5), tMax), farthest / toKm);
        const distance = min(cloud.alpha.greaterThan(0.002).select(cloud.depth, empty).mul(toKm), farthest);
        const counted = mode === "steps" ? (cloud.steps ?? float(0)).div(mostSteps) : float(0);
        side.assign(vec4(distance, openOf(air, direction, tMax), 0, counted));
        return vec4(mode === "lighting" ? cloud.light : seen, cloud.alpha);
    });
}

/** The history: this frame's marched pixels, and for the others last frame's history where their clouds were. */
const resolve = (air: CloudAir): Node => twoOutputs(side =>
{
    const pixel = floor(uv().mul(historySize));
    const block = floor(pixel.mul(0.5));
    const marched = abs(pixel.sub(block.mul(2)).sub(marchOffset)).dot(vec2(1)).lessThan(0.5);
    const { direction, slant } = rayAt(pixel.mul(2).add(1).div(fullSize));
    const open = openOf(air, direction, reachOf(air, farDepth(pixel), direction, slant));

    // The marched pixels round this one: their range for clamping, and a blend of those with the
    // scene as far in front as here, for when there is no history.
    const lowest = vec4(1e4).toVar();
    const highest = vec4(-1e4).toVar();
    const nearColour = vec4(0).toVar();
    const nearAux = vec4(0).toVar();
    const nearWeight = float(0).toVar();
    const ownColour = vec4(0).toVar();
    const ownAux = vec4(0).toVar();
    for (const dy of [-1, 0, 1])
    {
        for (const dx of [-1, 0, 1])
        {
            const other = clamp(block.add(vec2(dx, dy)), vec2(0), marchSize.sub(1));
            const at = other.add(0.5).div(marchSize);
            const colour = marchColour.sample(at);
            const aux = marchAux.sample(at);
            lowest.assign(min(lowest, colour));
            highest.assign(max(highest, colour));
            const apart = abs(other.mul(2).add(marchOffset).sub(pixel));
            const alike = float(1).sub(smoothstep(0.05, 0.3, abs(aux.g.sub(open)))).add(1e-4);
            const weight = max(float(1).sub(apart.x.div(3)), 0.02).mul(max(float(1).sub(apart.y.div(3)), 0.02)).mul(alike);
            nearColour.addAssign(colour.mul(weight));
            nearAux.addAssign(aux.mul(weight));
            nearWeight.addAssign(weight);
            if (dx === 0 && dy === 0)
            {
                ownColour.assign(colour);
                ownAux.assign(aux);
            }
        }
    }
    nearColour.divAssign(nearWeight);
    nearAux.divAssign(nearWeight);

    // Where the clouds this pixel shows were on screen last frame: at its own march's distance, or
    // the blend of those round it, so the picture's motion has no steps from block to block.
    const here = uv();
    const far = marched.select(ownAux.r, nearAux.r).mul(1000);
    const before = previousClip.mul(vec4(direction.mul(far).add(eyeMove), 1));
    const there = before.xy.div(max(before.w, 1e-6)).mul(vec2(0.5, -0.5)).add(0.5);
    const onScreen = before.w.greaterThan(0).and(there.x.greaterThan(0)).and(there.x.lessThan(1)).and(there.y.greaterThan(0)).and(there.y.lessThan(1));
    const past = pastColour.sample(there);
    const pastSide = pastAux.sample(there);
    const kept = onScreen.and(historyOn.greaterThan(0.5)).and(abs(pastSide.g.sub(open)).lessThan(0.25));
    // Still pictures keep their history as it is; moving ones are held to what is marched now.
    const moved = there.sub(here).mul(historySize).length();
    const moving = smoothstep(0.05, 0.5, moved);
    const held = mix(past, clamp(past, lowest, highest), moving);
    const age = kept.select(pastSide.b, 0);

    const colour = vec4(0).toVar();
    const aux = vec4(0).toVar();
    If(marched, () =>
    {
        const share = kept.select(max(float(1).sub(age), mix(float(fresh.still), float(fresh.moving), moving)), 1);
        // A moving picture cannot average a march's grain over time, so half of it is averaged over its neighbours.
        colour.assign(mix(held, mix(ownColour, nearColour, moving.mul(0.5)), share));
        aux.assign(vec4(ownAux.r, open, min(age.add(ageing), 1), mix(pastSide.a, ownAux.a, share)));
    }).ElseIf(kept, () =>
    {
        colour.assign(held);
        aux.assign(vec4(pastSide.r, open, min(age.add(ageing), 1), pastSide.a));
    }).Else(() =>
    {
        colour.assign(nearColour);
        aux.assign(vec4(nearAux.r, nearAux.g, 0, nearAux.a));
    });
    side.assign(aux);
    return colour;
});

/** The clouds at a canvas pixel: the history's four nearest pixels, weighted by how alike the scene's depth is. */
function cloudsAt(here: Vec2, open: Float): { colour: Vec4; aux: Vec4 }
{
    const spot = here.mul(fullSize).mul(0.5).sub(0.5);
    const corner = floor(spot);
    const part = spot.sub(corner);
    const colour = vec4(0).toVar();
    const aux = vec4(0).toVar();
    const plainColour = vec4(0).toVar();
    const plainAux = vec4(0).toVar();
    const weight = float(0).toVar();
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const)
    {
        const at = clamp(corner.add(vec2(dx, dy)), vec2(0), historySize.sub(1)).add(0.5).div(historySize);
        const tapColour = nowColour.sample(at);
        const tapAux = nowAux.sample(at);
        const plain = (dx === 0 ? float(1).sub(part.x) : part.x).mul(dy === 0 ? float(1).sub(part.y) : part.y);
        const alike = plain.mul(float(1).sub(smoothstep(0.05, 0.3, abs(tapAux.g.sub(open)))));
        colour.addAssign(tapColour.mul(alike));
        aux.addAssign(tapAux.mul(alike));
        weight.addAssign(alike);
        plainColour.addAssign(tapColour.mul(plain));
        plainAux.addAssign(tapAux.mul(plain));
    }
    // With no pixel alike, all four scaled by what the scene leaves open here; nothing in front of the layer.
    const found = weight.greaterThan(0.01);
    const scale = open.greaterThan(0).select(1, 0);
    return {
        colour: found.select(colour.div(max(weight, 0.01)), plainColour.mul(open)).mul(scale),
        aux: found.select(aux.div(max(weight, 0.01)), plainAux),
    };
}

/**
 * The canvas's picture: the clouds over the scene, or a debug view:
 * - alpha: the clouds' alpha in grey;
 * - steps: steps taken through the layer as a heat map, blue to red, black where the ray missed it;
 * - lighting: the clouds' light alone, without their colour or the air in front, over black;
 * - skyground: sky pixels in red and ground pixels in green, by luminance, with the clouds' alpha
 *   in blue, so a seam between the two shows as a jump in blue along the edge;
 * - handover: the volume's alpha in red, the painting's it fades into in blue, luminance in green;
 * - history: the history's weight in green and what it lacks in red (all red after a reset), the
 *   clouds' alpha in blue.
 */
function composite(air: CloudAir, mode: CloudDebug): Node
{
    return Fn(() =>
    {
        const here = uv();
        const depth = sceneDepth.sample(here).r;
        const { direction, slant } = rayAt(here);
        const tMax = reachOf(air, depth, direction, slant);
        const { colour: near, aux } = cloudsAt(here, openOf(air, direction, tMax));
        // The painted far clouds lie behind the marched ones, and are left out where those hide them.
        const far = farCloudsSeen(air, direction, near.a.greaterThan(0.98).select(0, tMax)).toVar();
        const cloud = vec4(far.rgb.mul(float(1).sub(near.a)).add(near.rgb), float(1).sub(float(1).sub(near.a).mul(float(1).sub(far.a)))).toVar();
        const scene = sceneColour.sample(here);
        const picture = scene.rgb.mul(float(1).sub(cloud.a)).add(cloud.rgb);
        const lum = luminance(picture);
        if (mode === "alpha") {return vec4(vec3(cloud.a), 1);}
        if (mode === "lighting") {return vec4(near.rgb, 1);}
        if (mode === "skyground")
        {
            const sky = depthReversed() ? depth.lessThanEqual(0) : depth.greaterThanEqual(1);
            return vec4(sky.select(vec3(lum, 0, cloud.a), vec3(0, lum, cloud.a)), 1);
        }
        if (mode === "handover") {return vec4(near.a, lum.mul(0.5), cloud.a.sub(near.a), 1);}
        if (mode === "history") {return vec4(float(1).sub(aux.b), aux.b, near.a, 1);}
        if (mode === "steps")
        {
            const heat = aux.a.clamp(0, 1);
            return vec4(heat.greaterThan(0.5 / mostSteps).select(vec3(heat, float(1).sub(abs(heat.mul(2).sub(1))), float(1).sub(heat)), vec3(0)), 1);
        }
        return vec4(picture, mode === "off" ? cloud.a.oneMinus() : 1);
    })();
}

/** The face of the weather map drawn last, and how far the wind had blown when the whole map was last right, in metres. */
let weatherFace = 0;
let weatherBlown = Number.NaN;
let weatherBody: Planet | null = null;

// Draws the weather map: all of it on another body or when the wind has blown far since, as after a jump of the clock, else the next of its six faces.
function drawWeather(quad: QuadMesh): void
{
    const blown = cloudsBlown();
    const whole = cloudBody() !== weatherBody || !(Math.abs(blown - weatherBlown) < 200);
    const size = weatherMap.width / 3;
    weatherFace = (weatherFace + 1) % 6;
    weatherMap.scissor.set(weatherFace % 3 * size, Math.floor(weatherFace / 3) * size, size, size);
    weatherMap.scissorTest = !whole;
    weatherBody = drawQuad(quad, weatherMap, !whole) ? cloudBody() : null;
    weatherBlown = blown;
}

let shown: CloudDebug = "off";
let frame = 0;
/** Whether last frame left a history this one can read. */
let haveHistory = false;
const previousEye = { x: 0, y: 0, z: 0 };
let previousBlown = 0;
const forward = new Vector3();
const previousForward = new Vector3();
const rotation = new Matrix4();
const clip = new Matrix4();

function halton(index: number, base: number): number
{
    let [result, fraction] = [0, 1];
    for (let i = index; i > 0; i = Math.floor(i / base))
    {
        fraction /= base;
        result += fraction * (i % base);
    }
    return result;
}

function resize(sceneTarget: RenderTarget): void
{
    const { width, height } = sceneTarget;
    if (fullSize.value.x === width && fullSize.value.y === height) {return;}
    const half = [Math.ceil(width / 2), Math.ceil(height / 2)] as const;
    const quarter = [Math.ceil(half[0] / 2), Math.ceil(half[1] / 2)] as const;
    fullSize.value.set(width, height);
    historySize.value.set(...half);
    marchSize.value.set(...quarter);
    marchTarget.setSize(...quarter);
    for (const history of histories) {history.setSize(...half);}
    haveHistory = false;
}

// A move the history cannot follow: more than a quarter of the way to the cloud layer in one frame,
// or a jump of the clouds' clock.
function jumped(): boolean
{
    if (Math.abs(cloudsBlown() - previousBlown) > 500) {return true;}
    const moved = Math.hypot(eye.x - previousEye.x, eye.y - previousEye.y, eye.z - previousEye.z);
    const from = relative(cloudBody(), eye);
    const height = Math.hypot(from.x, from.y, from.z) - home.radius;
    const toLayer = Math.max(height - 4500, 2500 - height, 0);
    return moved > 0.25 * (toLayer + 500) || forward.dot(previousForward) < largestTurn;
}

// Sets the passes' uniforms for the frame's camera and picks the history to read and the one to write, which it returns.
function pose(): RenderTarget
{
    rotation.makeRotationFromQuaternion(camera.quaternion);
    forward.set(0, 0, -1).applyMatrix4(rotation);
    if (haveHistory && jumped()) {haveHistory = false;}
    const [read, write] = frame % 2 === 0 ? histories : [histories[1], histories[0]];
    pastColour.value = textureOf(read, 0);
    pastAux.value = textureOf(read, 1);
    nowColour.value = textureOf(write, 0);
    nowAux.value = textureOf(write, 1);
    const [dx, dy] = order[frame % order.length] ?? order[0];
    marchOffset.value.set(dx, dy);
    jitterShift.value = frame % 64;
    // One place per round of four frames, from the Halton sequence, so every pixel of a block gets each.
    const round = Math.floor(frame / order.length) % 8 + 1;
    rayShift.value.set(halton(round, 2) - 0.5, halton(round, 3) - 0.5);
    const tan = Math.tan(camera.fov * Math.PI / 360);
    tanHalf.value.set(tan * camera.aspect, tan);
    viewToScene.value.setFromMatrix4(rotation);
    // Depth to distance from the projection's own terms; WebGL's ordinary depth runs from -1 to 1.
    const [c, d] = [camera.projectionMatrix.elements[10], camera.projectionMatrix.elements[14]];
    if (depthReversed()) {depthToDistance.value.set(d, 1, c);}
    else {depthToDistance.value.set(-d, -2, 1 - c);}
    const blown = cloudsBlown() - previousBlown;
    eyeMove.value.set(eye.x - previousEye.x - cloudDrift[0] * blown, eye.y - previousEye.y - cloudDrift[1] * blown, eye.z - previousEye.z - cloudDrift[2] * blown);
    historyOn.value = haveHistory ? 1 : 0;
    return write;
}

// Keeps what the next frame's history needs to know of this one.
function remember(): void
{
    clip.multiplyMatrices(camera.projectionMatrix, rotation.invert());
    previousClip.value.copy(clip);
    Object.assign(previousEye, eye);
    previousBlown = cloudsBlown();
    previousForward.copy(forward);
    frame++;
}

function makePasses(air: CloudAir, scene: RenderTarget): CloudPasses
{
    sceneColour.value = scene.texture;
    if (scene.depthTexture) {sceneDepth.value = scene.depthTexture;}

    // A debug view marches and composites with shaders of its own, built when first shown, so the
    // normal ones are untouched.
    const marches = new Map<CloudDebug, QuadMesh>();
    const pictures = new Map<CloudDebug, Node>();
    const marchQuad = (view: CloudDebug): QuadMesh =>
    {
        // Only these change the march; every other view shows the normal one differently.
        const key = view === "steps" || view === "lighting" || view === "nodither" ? view : "off";
        const quad = marches.get(key) ?? screenQuad(march(air, key));
        marches.set(key, quad);
        return quad;
    };
    const resolveQuad = screenQuad(resolve(air));
    const weatherQuad = screenQuad(weatherPicture);
    let write: RenderTarget = histories[0];

    return {
        before: view =>
        {
            resize(scene);
            if (view !== shown) {haveHistory = false;}
            shown = view;
            write = pose();
            drawWeather(weatherQuad);
        },
        after: () =>
        {
            drawQuad(marchQuad(shown), marchTarget);
            haveHistory = drawQuad(resolveQuad, write);
            remember();
        },
        picture: view =>
        {
            const node = pictures.get(view) ?? composite(air, view);
            pictures.set(view, node);
            return node;
        },
    };
}

/** The clouds of src/clouds.ts, a marched volume near the camera and a painting far off, laid over the scene by the passes here. */
export function volumeClouds(air: CloudAir): CloudLayer
{
    return {
        floor: cloudFloor,
        shadow: point => cloudShadow(point, air.sun),
        show: setCloudBody,
        update: updateClouds,
        reset: () => { haveHistory = false; },
        passes: scene => makePasses(air, scene),
    };
}
