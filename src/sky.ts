import { exp, float, Fn, fract, If, luminance, max, min, mix, output, positionWorld, renderGroup, screenCoordinate, smoothstep, sqrt, uniform, uv, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { BackSide, Color, CustomBlending, DirectionalLight, HemisphereLight, Mesh, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, SphereGeometry, Vector3 } from "three/webgpu";

import type { Scattered } from "./air.ts";
import { airTo, drawAir, loadAir, sunReaching } from "./air.ts";
import type { CloudDebug, CloudProbe, CloudSight } from "./clouds.ts";
import { cloudsAlong, cloudShadow, cloudSpan, farClouds, updateClouds } from "./clouds.ts";
import { eye, toScene } from "./origin.ts";
import { color } from "./palette.ts";
import { camera, scene } from "./renderer.ts";
import { castShadows } from "./shadows.ts";
import type { Planet } from "./system.ts";
import { groundHeight, home, placeSun, planets, relative, startSunAngle, sun, surfaceDistance } from "./system.ts";
import { addBody } from "./world.ts";

// The sky: the sun, and the atmosphere of the nearest body that has one. Each body's air
// (src/system.ts) sets its own scattering, so the home planet's sunsets go red and the desert
// planet's dusty sky goes butterscotch, with a blue glow round a low sun. Only one body's air is
// drawn at a time; the others are far.
//
// Three places read the same tables of the air's light (src/air.ts). A shell at the atmosphere's
// top, drawn from inside (back faces), paints the sky wherever no ground is in front: a blue rim from
// orbit, a blue sky from the ground, warm towards the sunset line. It is blended over the stars and
// grows opaque where the sky is bright, so stars fade out in daylight. The scene's fog node gives
// every lit object the haze between it and the camera, and darkens it by the air and planet
// between it and the sun, so the planet has a night side and the ground warms at sunset; on the
// night side the dim fill light is raised, so the ground stays readable. The clouds of src/clouds.ts,
// drawn over the scene by src/cloud-pass.ts, get the air between them and the camera here
// (`cloudsSeen`) and their sunlight through the air; the fog node darkens the ground in their
// shadow. Only the home planet has clouds.
//
// The sun's disc is drawn where the sun is, behind everything but the shell, dimmed and reddened by
// the air in front of it. The light comes from the sun's position as seen from the camera.
//
// Shader maths runs in units of the sky body's radius, so 32-bit floats keep the camera's height to
// a few centimetres; the camera's distances to the spheres are worked out in 64 bits on the CPU.

/** The share of a lit surface's colour left in the planet's shadow, reddened at sunset by the air the sunlight crossed. */
const shadowFloor = 0.7;
/**
 * How much the dim blue fill light is then raised in the planet's shadow, standing in for moon-
 * and starlight, so the night side is dark but its ground can still be read. Lambert shading
 * already takes the sun away there.
 */
const nightLift = 3;

// In the render group, so a change reaches every material at the next render, not only moved objects.
const sunDirection = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
/** The camera's position relative to the sky body's centre, in its radii. */
const eyeAt = uniform(new Vector3()).setGroup(renderGroup);
/** The camera's squared distance from the centre minus the squared radius. */
const eyeOffset = uniform(0).setGroup(renderGroup);
const planetRadius = uniform(home.radius).setGroup(renderGroup);

type Vec3 = Node<"vec3">;
type Float = Node<"float">;

// Light scattered towards the eye, squeezed into 0-1.
function exposed(light: Vec3): Vec3
{
    return vec3(1).sub(exp(light.negate()));
}

const sunColour = uniform(new Color(color("sunlight")));

// The sunlight that reaches a point through the air, for lighting the clouds. Softened while the
// sun is high, so noon clouds stay white, and in full near the horizon, so sunset reddens them.
function cloudSunlight(point: Vec3): Vec3
{
    const high = smoothstep(0.05, 0.5, point.normalize().dot(sunDirection));
    return max(sunReaching(point), 1e-6).pow(mix(float(1.3), float(0.4), high)).mul(mix(vec3(1), sunColour, 0.4));
}

/**
 * The clouds along a ray from the camera up to tMax (radii) and what they look like through the air
 * in front of them, premultiplied by their alpha; jitter (0-1) places the march's steps.
 */
export function cloudsSeen(direction: Vec3, tMax: Float, jitter: Float, probe: CloudProbe): { cloud: CloudSight; seen: Vec3 }
{
    const cloud = cloudsAlong(eyeAt, direction, tMax, sunDirection, cloudSunlight, jitter, probe);
    const { light, through } = airTo(direction, cloud.depth);
    const veil = exposed(light);
    return { cloud, seen: cloud.light.mul(through).mul(vec3(1).sub(veil)).add(veil.mul(cloud.alpha)) };
}

/**
 * The painted far clouds on a ray from the camera up to tMax (radii), as seen through the air in
 * front of them: their light premultiplied by their alpha, and the alpha.
 */
export function farCloudsSeen(direction: Vec3, tMax: Float): Node<"vec4">
{
    const cloud = farClouds(eyeAt, direction, tMax, sunDirection, cloudSunlight);
    const seen = vec4(0).toVar();
    // The air's tables are read only where there is cloud to see through it.
    If(cloud.alpha.greaterThan(0.002), () =>
    {
        const { light, through } = airTo(direction, cloud.depth);
        const veil = exposed(light);
        seen.assign(vec4(cloud.light.mul(through).mul(vec3(1).sub(veil)).add(veil.mul(cloud.alpha)), cloud.alpha));
    });
    return seen;
}

/** The stretch of a ray from the camera through the cloud layer; see cloudSpan. */
export function cloudStretch(direction: Vec3): ReturnType<typeof cloudSpan>
{
    return cloudSpan(eyeAt, direction);
}

/** How far a ray from the camera goes before it meets the sky body's sphere, in radii; 1000 when it misses. */
export function skyReach(direction: Vec3): Float
{
    const b = eyeAt.dot(direction);
    // From far out b² is too coarse to take the offset from; the ray's closest distance to the centre is not.
    const closest = eyeAt.cross(direction).length();
    const ground = eyeAt.dot(eyeAt).greaterThan(4).select(float(1).sub(closest).mul(closest.add(1)), b.mul(b).sub(eyeOffset));
    const hit = b.negate().sub(sqrt(max(ground, 0)));
    return ground.greaterThan(0).and(hit.greaterThan(0)).select(hit, 1e3);
}

// The shell: back faces only, so it shows from inside and, from outside, beyond the planet's edge.
const skyMaterial = new MeshBasicNodeMaterial({ side: BackSide, transparent: true, depthWrite: false, fog: false });
skyMaterial.blending = CustomBlending;
skyMaterial.blendSrc = OneFactor;
skyMaterial.blendDst = OneMinusSrcAlphaFactor;

// The sky's colour from the light scattered along a ray, and how much it covers the stars behind.
function skyOf({ light, through }: Scattered): { colour: Vec3; veil: Float }
{
    const colour = exposed(light);
    return { colour, veil: max(float(1).sub(through.dot(vec3(1 / 3))), smoothstep(0.004, 0.04, luminance(colour))) };
}

// Half an 8-bit output step of noise per pixel, so smooth gradients don't band. The step is in
// display (sRGB) terms, so it is scaled to the linear colour it is added to.
function dithered(colour: Vec3): Vec3
{
    const noise = fract(fract(screenCoordinate.x.mul(0.067_11).add(screenCoordinate.y.mul(0.005_84))).mul(52.98)).sub(0.5);
    return colour.add(max(colour, 1e-4).pow(0.545).mul(noise.mul(2.2 / 255)));
}

function skyColour(dither: boolean): Node<"vec4">
{
    return Fn(() =>
    {
        const sky = skyOf(airTo(positionWorld.normalize()));
        return vec4(dither ? dithered(sky.colour) : sky.colour, sky.veil);
    })();
}
// A unit sphere, scaled and moved to the sky body's air.
const shell = new Mesh(new SphereGeometry(1, 128, 64), skyMaterial);
shell.frustumCulled = false;
shell.renderOrder = 1;
scene.add(shell);
const shellBody = addBody(shell, home.position);

// The sun's disc and a soft glow round it, a camera-facing square drawn after the shell. The disc
// covers the sky behind it and the glow adds to it, so the disc keeps its colour against a bright sky.
const discMaterial = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
discMaterial.blending = CustomBlending;
discMaterial.blendSrc = OneFactor;
discMaterial.blendDst = OneMinusSrcAlphaFactor;
discMaterial.colorNode = Fn(() =>
{
    const r = uv().sub(0.5).length().mul(8);
    const core = float(1).sub(smoothstep(0.95, 1.05, r));
    const glow = max(float(1).sub(r.div(4)), 0).pow(3).mul(0.5);
    const { through } = airTo(positionWorld.normalize());
    // A disc dimmed by thick air covers less of the sky, so it fades into the glow round it rather than showing dark.
    return vec4(through.mul(sunColour).mul(core.mul(5).add(glow)), core.mul(min(max(through.x, max(through.y, through.z)).mul(2), 1)));
})();
// The square is eight of the sun's radii across: the disc fills its middle quarter.
const discSize = 8 * sun.radius;
const disc = new Mesh(new PlaneGeometry(discSize, discSize), discMaterial);
disc.frustumCulled = false;
disc.renderOrder = 2;
scene.add(disc);

/** Haze and the sun's shadow for every lit object, with the clouds' shadow where there are clouds; the scene's fog node. */
function haze(clouds: boolean): Node<"vec4">
{
    return Fn(() =>
    {
        const offset = positionWorld.div(planetRadius);
        const distance = offset.length();
        const direction = offset.div(distance);
        const ground = eyeAt.add(offset);
        const reaching = sunReaching(ground);
        const sunlit = mix(vec3(shadowFloor), vec3(1), reaching).mul(mix(float(nightLift), float(1), reaching.dot(vec3(1 / 3))));
        const shade = clouds ? sunlit.mul(cloudShadow(ground, sunDirection)) : sunlit;
        const { light, through } = airTo(direction, distance);
        // A screen blend: as if ground and haze went through the same exposure curve, so bright ground doesn't clip.
        const veil = exposed(light);
        return vec4(output.rgb.mul(shade).mul(through).mul(vec3(1).sub(veil)).add(veil), output.a);
    })();
}

const hazes = { clear: haze(false), cloudy: haze(true) };
// The plain sky is for the debug view without dither.
const skies = { dithered: skyColour(true), plain: skyColour(false) };
let cloudDebug: CloudDebug = "off";

const sunLight = new DirectionalLight(color("sunlight"), 3);
castShadows(sunLight);
scene.add(sunLight, sunLight.target, new HemisphereLight(color("spaceFill"), color("space"), 2));

let sunAngle = startSunAngle;
let atmosphereOn = true;
let cloudsOn = true;
/** The body whose air is drawn: the one with air whose surface is nearest. */
let skyBody: Planet = home;

// The sky shell's colour and the fog node for the current switches and sky body.
function applySky(): void
{
    shell.visible = atmosphereOn;
    skyMaterial.colorNode = cloudsDrawn() && cloudDebug === "nodither" ? skies.plain : skies.dithered;
    skyMaterial.needsUpdate = true;
    Object.assign(scene, { fogNode: atmosphereOn ? (cloudsDrawn() ? hazes.cloudy : hazes.clear) : null });
}

// Loads a body's air into the shaders' uniforms, in units of its radius, and moves the shell there.
function showAir(body: Planet): void
{
    const air = body.atmosphere;
    if (!air) {return;}
    skyBody = body;
    const r = body.radius;
    planetRadius.value = r;
    loadAir(air, r);
    shell.scale.setScalar((r + air.top) * 1.01);
    shellBody.position = { ...body.position };
    applySky();
}

// The body with air whose surface is nearest the camera.
function nearestAir(): Planet
{
    let best = skyBody;
    for (const body of planets)
    {
        if (body.atmosphere && surfaceDistance(body, eye) < surfaceDistance(best, eye)) {best = body;}
    }
    return best;
}

/** Moves the sun round the home planet to an angle from overhead at its north pole, in degrees; 90 is sunset there, 180 midnight. */
export function setSunAngle(degrees: number): void
{
    sunAngle = ((degrees % 360) + 360) % 360;
    placeSun(sunAngle);
}

/** The sun's angle from overhead at the home planet's north pole, in degrees. */
export function sunAngleNow(): number
{
    return sunAngle;
}

/** Turns the atmosphere's shell and haze on or off, for comparing frame times. */
export function setAtmosphere(on: boolean): void
{
    atmosphereOn = on;
    applySky();
}

/** Turns the clouds on or off, for comparing frame times; they belong to the atmosphere and show only with it. */
export function setClouds(on: boolean): void
{
    cloudsOn = on;
    applySky();
}

/** Shows a cloud debug view in place of the clouds' normal look, or "off"; src/cloud-pass.ts draws it. */
export function setCloudDebug(mode: CloudDebug): void
{
    cloudDebug = mode;
    applySky();
}

/** The cloud debug view shown, or "off". */
export function cloudDebugShown(): CloudDebug
{
    return cloudDebug;
}

/** Whether the frame has clouds: they are on, the air is, and the sky body has them. */
export function cloudsDrawn(): boolean
{
    return cloudsOn && atmosphereOn && skyBody.atmosphere?.clouds === true;
}

/** Whether the clouds are switched on. */
export function cloudsShown(): boolean
{
    return cloudsOn;
}

/** Whether the atmosphere is drawn. */
export function atmosphereShown(): boolean
{
    return atmosphereOn;
}

/** Updates the sky for the camera's current pose; call once per frame after the camera is placed. */
export function updateSky(): void
{
    const nearest = nearestAir();
    if (nearest !== skyBody) {showAir(nearest);}
    const { x, y, z } = relative(skyBody, eye);
    const r = skyBody.radius;
    eyeAt.value.set(x / r, y / r, z / r);
    // (r - R)(r + R) rather than r² - R², so the camera's height survives the subtraction.
    const radii = Math.hypot(x, y, z) / r;
    eyeOffset.value = (radii - 1) * (radii + 1);
    const fromHome = relative(home, eye);
    updateClouds(fromHome.x, fromHome.y, fromHome.z, groundHeight(home, eye));
    toScene(sun.position, disc.position);
    sunDirection.value.copy(disc.position).normalize();
    sunLight.position.copy(sunDirection.value);
    disc.quaternion.copy(camera.quaternion);
    if (atmosphereOn) {drawAir(x / r, y / r, z / r, sunDirection.value);}
}

setSunAngle(startSunAngle);
showAir(home);
