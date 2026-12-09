import { exp, float, Fn, Loop, luminance, max, min, mix, output, positionWorld, renderGroup, smoothstep, sqrt, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { BackSide, Color, CustomBlending, DirectionalLight, HemisphereLight, Mesh, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, SphereGeometry, Vector2, Vector3 } from "three/webgpu";

import type { CloudSight } from "./clouds.ts";
import { cloudsAlong, cloudShadow, updateClouds } from "./clouds.ts";
import { atmosphereTop, scaleHeight } from "./flight.ts";
import { eye, toScene } from "./origin.ts";
import { color } from "./palette.ts";
import { camera, scene } from "./renderer.ts";
import { home, placeSun, startSunAngle, sun } from "./system.ts";
import { addBody } from "./world.ts";

// The sky: the sun, and the home planet's atmosphere, 60 km deep, shaded in TSL by integrating Rayleigh and Mie
// scattering along the view ray in a few steps, each lit through a short march towards the sun.
//
// Three places use the same integral. A shell at the atmosphere's top, drawn from inside (back
// faces), paints the sky wherever no ground is in front: a blue rim from orbit, a blue sky from
// the ground, warm towards the sunset line. It is blended over the stars and grows opaque where the
// sky is bright, so stars fade out in daylight. The scene's fog node gives every lit object the
// haze between it and the camera, and darkens it by the air and planet between it and the sun, so
// the planet has a night side and the ground warms at sunset. The sun's disc is drawn where the sun
// is, behind everything but the shell, dimmed and reddened by the air in front of it. The light
// comes from the sun's position as seen from the camera.
//
// The clouds of src/clouds.ts ride on the shell and the fog node: each marches its ray through the
// cloud layer first, puts the clouds in front of what lies behind, and hazes them by the air
// between them and the camera only; the fog node also darkens the ground in their shadow.
//
// Shader maths runs in units of the home planet's radius, so 32-bit floats keep the camera's height to
// a few centimetres; the camera's distances to the two spheres are worked out in 64 bits here.

const planetRadius = home.radius;
const top = 1 + atmosphereTop / planetRadius;
const rayleighHeight = scaleHeight / planetRadius;
const mieHeight = 1200 / planetRadius;
// Earth's sea-level scattering coefficients per metre, scaled to planet radii. They are what makes
// the sky blue and the sunset red, so they stay physical rather than palette roles.
const rayleigh = vec3(5.8e-6, 13.5e-6, 33.1e-6).mul(planetRadius);
const mie = 5e-6 * planetRadius;
const mieAbsorb = 1.1;
const mieShape = 0.76;
/**
 * Sunlight strength before the sky's exposure curve: the directional light's 3, raised as an
 * allowance for the multiple scattering left out. Shell and haze share it, or the horizon shows a seam.
 */
const sunPower = 8;
/** The share of a lit surface's colour left in the planet's shadow; Lambert shading already darkens the night side. */
const shadowFloor = 0.7;
/** How soft the planet's shadow edge is, in planet radii (about 3 km). */
const shadowSoftness = 0.005;

// In the render group, so a change reaches every material at the next render, not only moved objects.
const sunDirection = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
/** The camera's position relative to the home planet's centre, in planet radii. */
const eyeAt = uniform(new Vector3()).setGroup(renderGroup);
/** The camera's squared distance from the centre minus the squared radius of the planet and of the atmosphere's top. */
const eyeOffsets = uniform(new Vector2()).setGroup(renderGroup);

type Vec3 = Node<"vec3">;
type Float = Node<"float">;

// The density of each kind of air at a point; below the radius it stays at its sea-level value.
function density(point: Vec3): { r: Float; m: Float }
{
    const height = max(point.length().sub(1), 0);
    return { r: exp(height.div(-rayleighHeight)), m: exp(height.div(-mieHeight)) };
}

function extinction(r: Float, m: Float): Vec3
{
    return rayleigh.mul(r).add(m.mul(mie * mieAbsorb));
}

// Optical depth (Rayleigh, Mie) from a point to the atmosphere's top along the sun, in a few steps.
// A ray that passes through the planet gets a depth no light survives, softened at the edge, so the
// terminator doesn't depend on how many steps sample the planet's inside.
function towardsSun(point: Vec3, steps: number): { r: Float; m: Float }
{
    const b = point.dot(sunDirection);
    const c = point.dot(point).sub(top * top);
    const length = b.negate().add(sqrt(max(b.mul(b).sub(c), 0)));
    const r = float(0).toVar();
    const m = float(0).toVar();
    Loop(steps, ({ i }) =>
    {
        const air = density(point.add(sunDirection.mul(length.mul(float(i).add(0.5).div(steps)))));
        r.addAssign(air.r);
        m.addAssign(air.m);
    });
    const closest = sqrt(max(point.dot(point).sub(b.mul(b)), 0));
    const blocked = b.lessThan(0).select(float(1).sub(smoothstep(1 - shadowSoftness, 1 + shadowSoftness, closest)), float(0)).mul(100);
    const step = length.div(steps);
    return { r: r.mul(step).add(blocked), m: m.mul(step).add(blocked) };
}

/** Light scattered towards the camera along part of a view ray, and the share of light from beyond that gets through. */
interface Scattered {
    light: Vec3;
    through: Vec3;
}

function phased(lightR: Vec3, lightM: Vec3, direction: Vec3): Vec3
{
    const mu = direction.dot(sunDirection);
    const phaseR = mu.mul(mu).add(1).mul(3 / (16 * Math.PI));
    const g2 = mieShape * mieShape;
    const phaseM = float(3 * (1 - g2) / (8 * Math.PI * (2 + g2))).mul(mu.mul(mu).add(1)).div(max(mu.mul(-2 * mieShape).add(1 + g2), 1e-4).pow(1.5));
    return lightR.mul(rayleigh).mul(phaseR).add(lightM.mul(phaseM.mul(mie))).mul(sunPower);
}

/**
 * The light scattered towards the camera along a view ray up to tMax, and the share of light behind
 * that gets through; with a split distance, also the same for the stretch in front of it.
 */
function scatter(direction: Vec3, tMax: Float, steps: number, sunSteps: number, split?: Float): Scattered & { front: Scattered }
{
    const b = eyeAt.dot(direction);
    const reach = sqrt(max(b.mul(b).sub(eyeOffsets.y), 0));
    const start = max(b.negate().sub(reach), 0);
    const span = max(min(b.negate().add(reach), tMax).sub(start), 0);
    const depthR = float(0).toVar();
    const depthM = float(0).toVar();
    const lightR = vec3(0).toVar();
    const lightM = vec3(0).toVar();
    const frontDepth = vec2(0).toVar();
    const frontR = vec3(0).toVar();
    const frontM = vec3(0).toVar();
    Loop(steps, ({ i }) =>
    {
        // Steps bunch up near the camera, where the air is densest on a ray from the ground.
        const s = float(i).add(0.5).div(steps);
        const ds = span.mul(s).mul(2 / steps);
        const t = start.add(span.mul(s).mul(s));
        const point = eyeAt.add(direction.mul(t));
        const air = density(point);
        depthR.addAssign(air.r.mul(ds));
        depthM.addAssign(air.m.mul(ds));
        const sun = towardsSun(point, sunSteps);
        const reaching = exp(extinction(depthR.add(sun.r), depthM.add(sun.m)).negate());
        lightR.addAssign(reaching.mul(air.r.mul(ds)));
        lightM.addAssign(reaching.mul(air.m.mul(ds)));
        if (split)
        {
            const before = t.lessThan(split).select(ds, 0);
            frontDepth.addAssign(vec2(air.r, air.m).mul(before));
            frontR.addAssign(reaching.mul(air.r.mul(before)));
            frontM.addAssign(reaching.mul(air.m.mul(before)));
        }
    });
    return {
        light: phased(lightR, lightM, direction),
        through: exp(extinction(depthR, depthM).negate()),
        front: { light: phased(frontR, frontM, direction), through: exp(extinction(frontDepth.x, frontDepth.y).negate()) },
    };
}

// Light scattered towards the eye, squeezed into 0-1.
function exposed(light: Vec3): Vec3
{
    return vec3(1).sub(exp(light.negate()));
}

const sunColour = uniform(new Color(color("sunlight")));

// The sunlight that reaches a point through the air, for lighting the clouds. Softened while the
// sun is high, so noon clouds stay white, and in full near the horizon, so sunset reddens them.
function sunReaching(point: Vec3): Vec3
{
    const sun = towardsSun(point, 3);
    const high = smoothstep(0.05, 0.5, point.normalize().dot(sunDirection));
    return exp(extinction(sun.r, sun.m).mul(mix(float(1.3), float(0.4), high).negate())).mul(mix(vec3(1), sunColour, 0.4));
}

/** What the clouds along a ray look like from the camera, through the air in front of them; premultiplied by their alpha. */
function cloudsSeen(direction: Vec3, tMax: Float, steps: number, scatterSteps: number, sunSteps: number): { cloud: CloudSight; seen: Vec3; behind: Scattered }
{
    const cloud = cloudsAlong(eyeAt, direction, tMax, steps, sunDirection, sunReaching);
    const { light, through, front } = scatter(direction, tMax, scatterSteps, sunSteps, cloud.depth);
    const veil = exposed(front.light);
    const seen = cloud.light.mul(front.through).mul(vec3(1).sub(veil)).add(veil.mul(cloud.alpha));
    return { cloud, seen, behind: { light, through } };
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

function skyColour(clouds: boolean): Node<"vec4">
{
    return Fn(() =>
    {
        const direction = positionWorld.normalize();
        // Stop at the ground, or the sky would be lit through the planet where terrain dips below the radius.
        const b = eyeAt.dot(direction);
        const ground = b.mul(b).sub(eyeOffsets.x);
        const hit = b.negate().sub(sqrt(max(ground, 0)));
        const tMax = ground.greaterThan(0).and(hit.greaterThan(0)).select(hit, 1e3);
        if (!clouds)
        {
            const sky = skyOf(scatter(direction, tMax, 12, 4));
            return vec4(sky.colour, sky.veil);
        }
        const { cloud, seen, behind } = cloudsSeen(direction, tMax, 24, 12, 4);
        const sky = skyOf(behind);
        const clear = float(1).sub(cloud.alpha);
        return vec4(sky.colour.mul(clear).add(seen), sky.veil.mul(clear).add(cloud.alpha));
    })();
}
const shell = new Mesh(new SphereGeometry(planetRadius * top * 1.01, 128, 64), skyMaterial);
shell.frustumCulled = false;
shell.renderOrder = 1;
scene.add(shell);
addBody(shell, home.position);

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
    const { through } = scatter(positionWorld.normalize(), float(1e3), 8, 1);
    return vec4(through.mul(sunColour).mul(core.add(glow)), core);
})();
// The square is eight of the sun's radii across: the disc fills its middle quarter.
const discSize = 8 * sun.radius;
const disc = new Mesh(new PlaneGeometry(discSize, discSize), discMaterial);
disc.frustumCulled = false;
disc.renderOrder = 2;
scene.add(disc);

/** Haze, the sun's and the clouds' shadows and the clouds in front, for every lit object; the scene's fog node. */
function haze(clouds: boolean): Node<"vec4">
{
    return Fn(() =>
    {
        const offset = positionWorld.div(planetRadius);
        const distance = offset.length();
        const direction = offset.div(distance);
        const ground = eyeAt.add(offset);
        const sun = towardsSun(ground, 3);
        const sunlit = mix(float(shadowFloor), float(1), exp(extinction(sun.r, sun.m).negate()));
        // A screen blend: as if ground and haze went through the same exposure curve, so bright ground doesn't clip.
        const lit = (light: Vec3, through: Vec3, shade: Vec3): Vec3 =>
        {
            const veil = exposed(light);
            return output.rgb.mul(shade).mul(through).mul(vec3(1).sub(veil)).add(veil);
        };
        if (!clouds)
        {
            const { light, through } = scatter(direction, distance, 6, 3);
            return vec4(lit(light, through, sunlit), output.a);
        }
        const { cloud, seen, behind } = cloudsSeen(direction, distance, 12, 6, 3);
        const shaded = lit(behind.light, behind.through, sunlit.mul(cloudShadow(ground, sunDirection)));
        return vec4(shaded.mul(float(1).sub(cloud.alpha)).add(seen), output.a);
    })();
}

const hazes = { clear: haze(false), cloudy: haze(true) };
const skies = { clear: skyColour(false), cloudy: skyColour(true) };

const sunLight = new DirectionalLight(color("sunlight"), 3);
scene.add(sunLight, sunLight.target, new HemisphereLight(color("spaceFill"), color("space"), 2));

let sunAngle = startSunAngle;
let atmosphereOn = true;
let cloudsOn = true;

// The sky shell's colour and the fog node for the current switches.
function applySky(): void
{
    shell.visible = atmosphereOn;
    skyMaterial.colorNode = cloudsOn ? skies.cloudy : skies.clear;
    skyMaterial.needsUpdate = true;
    Object.assign(scene, { fogNode: atmosphereOn ? (cloudsOn ? hazes.cloudy : hazes.clear) : null });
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

/** Whether the clouds are drawn. */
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
    const [x, y, z] = [eye.x - home.position.x, eye.y - home.position.y, eye.z - home.position.z];
    eyeAt.value.set(x / planetRadius, y / planetRadius, z / planetRadius);
    // (r - R)(r + R) rather than r² - R², so the camera's height survives the subtraction.
    const radii = Math.hypot(x, y, z) / planetRadius;
    eyeOffsets.value.set((radii - 1) * (radii + 1), (radii - top) * (radii + top));
    updateClouds(x, y, z);
    toScene(sun.position, disc.position);
    sunDirection.value.copy(disc.position).normalize();
    sunLight.position.copy(sunDirection.value);
    disc.quaternion.copy(camera.quaternion);
}

setSunAngle(startSunAngle);
setAtmosphere(true);
