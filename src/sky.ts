import { abs, exp, float, Fn, fract, Loop, luminance, max, min, mix, output, positionWorld, renderGroup, screenCoordinate, smoothstep, sqrt, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { BackSide, Color, CustomBlending, DirectionalLight, HemisphereLight, Mesh, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, SphereGeometry, Vector2, Vector3 } from "three/webgpu";

import type { CloudDebug, CloudProbe, CloudSight } from "./clouds.ts";
import { cloudProbe, cloudsAlong, cloudShadow, updateClouds } from "./clouds.ts";
import { eye, toScene } from "./origin.ts";
import { color } from "./palette.ts";
import { camera, scene } from "./renderer.ts";
import type { Planet } from "./system.ts";
import { home, placeSun, planets, relative, startSunAngle, sun, surfaceDistance } from "./system.ts";
import { addBody } from "./world.ts";

// The sky: the sun, and the atmosphere of the nearest body that has one, shaded in TSL by
// integrating Rayleigh and Mie scattering along the view ray in a few steps, each lit through a
// short march towards the sun. Each body's air (src/system.ts) sets its own scattering, so the
// home planet's sunsets go red and the desert planet's dusty sky goes butterscotch, with a blue
// glow round a low sun. Only one body's air is drawn at a time; the others are far.
//
// Three places use the same integral. A shell at the atmosphere's top, drawn from inside (back
// faces), paints the sky wherever no ground is in front: a blue rim from orbit, a blue sky from
// the ground, warm towards the sunset line. It is blended over the stars and grows opaque where the
// sky is bright, so stars fade out in daylight. The scene's fog node gives every lit object the
// haze between it and the camera, and darkens it by the air and planet between it and the sun, so
// the planet has a night side and the ground warms at sunset; on the night side the dim fill light
// is raised, so the ground stays readable. The sun's disc is drawn where the sun
// is, behind everything but the shell, dimmed and reddened by the air in front of it. The light
// comes from the sun's position as seen from the camera.
//
// The clouds of src/clouds.ts ride on the shell and the fog node: each marches its ray through the
// cloud layer first, puts the clouds in front of what lies behind, and hazes them by the air
// between them and the camera only; the fog node also darkens the ground in their shadow. Only the
// home planet has clouds.
//
// Shader maths runs in units of the sky body's radius, so 32-bit floats keep the camera's height to
// a few centimetres; the camera's distances to the two spheres are worked out in 64 bits here.

/** The share of a lit surface's colour left in the planet's shadow, reddened at sunset by the air the sunlight crossed. */
const shadowFloor = 0.7;
/**
 * How much the dim blue fill light is then raised in the planet's shadow, standing in for moon-
 * and starlight, so the night side is dark but its ground can still be read. Lambert shading
 * already takes the sun away there.
 */
const nightLift = 3;
/** How soft the planet's shadow edge is, in planet radii (about 30 km on the home planet), standing in for the twilight that air bending and lighting the ground beyond it would give. */
const shadowSoftness = 0.05;

// In the render group, so a change reaches every material at the next render, not only moved objects.
const sunDirection = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
/** The camera's position relative to the sky body's centre, in its radii. */
const eyeAt = uniform(new Vector3()).setGroup(renderGroup);
/** The camera's squared distance from the centre minus the squared radius of the planet and of the atmosphere's top. */
const eyeOffsets = uniform(new Vector2()).setGroup(renderGroup);

// The sky body's air, in units of its radius; set by showAir.
const planetRadius = uniform(home.radius).setGroup(renderGroup);
const top = uniform(1).setGroup(renderGroup);
const rayleighHeight = uniform(1).setGroup(renderGroup);
const mieHeight = uniform(1).setGroup(renderGroup);
const rayleigh = uniform(new Vector3()).setGroup(renderGroup);
/** What the gas takes out of a ray per radius: what it scatters plus what its ozone absorbs. */
const gasExtinction = uniform(new Vector3()).setGroup(renderGroup);
const mie = uniform(new Vector3()).setGroup(renderGroup);
/** What the haze or dust takes out of a ray per radius: what it scatters plus what it absorbs. */
const mieExtinction = uniform(new Vector3()).setGroup(renderGroup);
const mieShape = uniform(new Vector3()).setGroup(renderGroup);
/** Shell and haze share it, or the horizon shows a seam. */
const sunPower = uniform(8).setGroup(renderGroup);

type Vec3 = Node<"vec3">;
type Float = Node<"float">;

/** How much of each kind of air there is at a point, or along a stretch: gas, and haze or dust. */
interface Air {
    r: Float;
    m: Float;
}

// The density of each kind of air at a point; below the radius it stays at its sea-level value.
function density(point: Vec3): Air
{
    const height = max(point.length().sub(1), 0);
    return { r: exp(height.div(rayleighHeight).negate()), m: exp(height.div(mieHeight).negate()) };
}

function extinction({ r, m }: Air): Vec3
{
    return gasExtinction.mul(r).add(mieExtinction.mul(m));
}

// Optical depth (Rayleigh, Mie) from a point to the atmosphere's top along the sun, in a few steps.
// A ray that passes through the planet gets a depth no light survives, softened at the edge, so the
// terminator doesn't depend on how many steps sample the planet's inside.
function towardsSun(point: Vec3, steps: number): Air
{
    const b = point.dot(sunDirection);
    const c = point.dot(point).sub(top.mul(top));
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
    // Faded in as the sun's direction turns away from the point's, so the edge has no seam where it turns.
    const blocked = float(1).sub(smoothstep(1 - shadowSoftness, 1 + shadowSoftness, closest)).mul(smoothstep(0, shadowSoftness, b.negate())).mul(100);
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
    // Cornette-Shanks per channel, so dust can throw one colour further forward than another.
    const g2 = mieShape.mul(mieShape);
    const phaseM = vec3(1).sub(g2).mul(3 / (8 * Math.PI)).div(g2.add(2)).mul(mu.mul(mu).add(1)).div(max(g2.add(1).sub(mieShape.mul(mu.mul(2))), 1e-4).pow(1.5));
    return lightR.mul(rayleigh).mul(phaseR).add(lightM.mul(phaseM).mul(mie)).mul(sunPower);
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
        const reaching = exp(extinction({ r: depthR.add(sun.r), m: depthM.add(sun.m) }).negate());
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
        through: exp(extinction({ r: depthR, m: depthM }).negate()),
        front: { light: phased(frontR, frontM, direction), through: exp(extinction({ r: frontDepth.x, m: frontDepth.y }).negate()) },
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
    return exp(extinction(sun).mul(mix(float(1.3), float(0.4), high).negate())).mul(mix(vec3(1), sunColour, 0.4));
}

/** What the clouds along a ray look like from the camera, through the air in front of them; premultiplied by their alpha. */
function cloudsSeen(direction: Vec3, tMax: Float, steps: number, scatterSteps: number, sunSteps: number, probe: CloudProbe): { cloud: CloudSight; seen: Vec3; behind: Scattered }
{
    const cloud = cloudsAlong(eyeAt, direction, tMax, steps, sunDirection, sunReaching, probe);
    const { light, through, front } = scatter(direction, tMax, scatterSteps, sunSteps, cloud.depth);
    const veil = exposed(front.light);
    const seen = cloud.light.mul(front.through).mul(vec3(1).sub(veil)).add(veil.mul(cloud.alpha));
    return { cloud, seen, behind: { light, through } };
}

/** The most looks a sky ray takes at the cloud layer (24 steps, one spare, two far looks), the top of the steps heat map. */
const mostLooks = 27;

/**
 * What a cloud debug view shows in place of the normal colour, or null to show it as it is:
 * - alpha: the clouds' alpha in grey;
 * - steps: looks taken at the layer as a heat map, blue to red, black where the ray missed it;
 * - lighting: the clouds' light alone, without their colour or the air in front, over black;
 * - skyground: the sky shell's pixels in red and the haze's (ground) in green, by luminance, with
 *   the clouds' alpha in blue, so a seam between the two shows as a jump in blue along the edge;
 * - handover: the near march's alpha in red, the far looks' beyond 25 km in blue, luminance in green.
 * A later view (which look a pixel uses, history weight) adds a case here and a probe in clouds.ts.
 */
function debugPicture(mode: CloudDebug, normal: Vec3, cloud: CloudSight, fromSky: boolean): Vec3 | null
{
    const lum = luminance(normal);
    const steps = cloud.steps ?? float(0);
    const far = cloud.farAlpha ?? float(0);
    if (mode === "alpha") {return vec3(cloud.alpha);}
    if (mode === "lighting") {return cloud.light;}
    if (mode === "skyground") {return fromSky ? vec3(lum, 0, cloud.alpha) : vec3(0, lum, cloud.alpha);}
    if (mode === "handover") {return vec3(cloud.alpha.sub(far), lum.mul(0.5), far);}
    if (mode === "steps")
    {
        const heat = steps.div(mostLooks).clamp(0, 1);
        return steps.greaterThan(0).select(vec3(heat, float(1).sub(abs(heat.mul(2).sub(1))), float(1).sub(heat)), vec3(0));
    }
    return null;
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

function skyColour(clouds: boolean, debug: CloudDebug = "off"): Node<"vec4">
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
            return vec4(dithered(sky.colour), sky.veil);
        }
        const { cloud, seen, behind } = cloudsSeen(direction, tMax, 24, 12, 4, cloudProbe(debug));
        const sky = skyOf(behind);
        const clear = float(1).sub(cloud.alpha);
        const colour = sky.colour.mul(clear).add(seen);
        const picture = debugPicture(debug, colour, cloud, true);
        if (picture) {return vec4(picture, 1);}
        return vec4(debug === "nodither" ? colour : dithered(colour), sky.veil.mul(clear).add(cloud.alpha));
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
    const { through } = scatter(positionWorld.normalize(), float(1e3), 8, 1);
    // A disc dimmed by thick air covers less of the sky, so it fades into the glow round it rather than showing dark.
    return vec4(through.mul(sunColour).mul(core.add(glow)), core.mul(min(max(through.x, max(through.y, through.z)).mul(2), 1)));
})();
// The square is eight of the sun's radii across: the disc fills its middle quarter.
const discSize = 8 * sun.radius;
const disc = new Mesh(new PlaneGeometry(discSize, discSize), discMaterial);
disc.frustumCulled = false;
disc.renderOrder = 2;
scene.add(disc);

/** Haze, the sun's and the clouds' shadows and the clouds in front, for every lit object; the scene's fog node. */
function haze(clouds: boolean, debug: CloudDebug = "off"): Node<"vec4">
{
    return Fn(() =>
    {
        const offset = positionWorld.div(planetRadius);
        const distance = offset.length();
        const direction = offset.div(distance);
        const ground = eyeAt.add(offset);
        const sun = towardsSun(ground, 3);
        const reaching = exp(extinction(sun).negate());
        const sunlit = mix(vec3(shadowFloor), vec3(1), reaching).mul(mix(float(nightLift), float(1), reaching.dot(vec3(1 / 3))));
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
        const { cloud, seen, behind } = cloudsSeen(direction, distance, 12, 6, 3, cloudProbe(debug));
        const shaded = lit(behind.light, behind.through, sunlit.mul(cloudShadow(ground, sunDirection)));
        const colour = shaded.mul(float(1).sub(cloud.alpha)).add(seen);
        return vec4(debugPicture(debug, colour, cloud, false) ?? colour, output.a);
    })();
}

const hazes = { clear: haze(false), cloudy: haze(true) };
const skies = { clear: skyColour(false), cloudy: skyColour(true) };
// The cloudy sky and haze of each debug view, built when first shown; each is its own shader, so
// the normal one is untouched.
const debugViews = new Map<CloudDebug, { sky: Node<"vec4">; haze: Node<"vec4"> }>();
let cloudDebug: CloudDebug = "off";

function cloudyNodes(): { sky: Node<"vec4">; haze: Node<"vec4"> }
{
    if (cloudDebug === "off") {return { sky: skies.cloudy, haze: hazes.cloudy };}
    let nodes = debugViews.get(cloudDebug);
    if (!nodes)
    {
        nodes = { sky: skyColour(true, cloudDebug), haze: haze(true, cloudDebug) };
        debugViews.set(cloudDebug, nodes);
    }
    return nodes;
}

const sunLight = new DirectionalLight(color("sunlight"), 3);
scene.add(sunLight, sunLight.target, new HemisphereLight(color("spaceFill"), color("space"), 2));

let sunAngle = startSunAngle;
let atmosphereOn = true;
let cloudsOn = true;
/** The body whose air is drawn: the one with air whose surface is nearest. */
let skyBody: Planet = home;

// The sky shell's colour and the fog node for the current switches and sky body.
function applySky(): void
{
    const cloudy = cloudsOn && skyBody.atmosphere?.clouds === true;
    const nodes = cloudy ? cloudyNodes() : { sky: skies.clear, haze: hazes.clear };
    shell.visible = atmosphereOn;
    skyMaterial.colorNode = nodes.sky;
    skyMaterial.needsUpdate = true;
    Object.assign(scene, { fogNode: atmosphereOn ? nodes.haze : null });
}

// Loads a body's air into the shaders' uniforms, in units of its radius, and moves the shell there.
function showAir(body: Planet): void
{
    const air = body.atmosphere;
    if (!air) {return;}
    skyBody = body;
    const r = body.radius;
    planetRadius.value = r;
    top.value = 1 + air.top / r;
    rayleighHeight.value = air.rayleighHeight / r;
    mieHeight.value = air.mieHeight / r;
    rayleigh.value.set(...air.rayleigh).multiplyScalar(r);
    gasExtinction.value.set(air.rayleigh[0] + air.ozone[0], air.rayleigh[1] + air.ozone[1], air.rayleigh[2] + air.ozone[2]).multiplyScalar(r);
    mie.value.set(...air.mie).multiplyScalar(r);
    mieExtinction.value.set(air.mie[0] + air.mieAbsorb[0], air.mie[1] + air.mieAbsorb[1], air.mie[2] + air.mieAbsorb[2]).multiplyScalar(r);
    mieShape.value.set(...air.mieShape);
    sunPower.value = air.sunPower;
    shell.scale.setScalar(r * top.value * 1.01);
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

/** Shows a cloud debug view in place of the clouds' normal look, or "off"; see debugPicture. */
export function setCloudDebug(mode: CloudDebug): void
{
    cloudDebug = mode;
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
    const nearest = nearestAir();
    if (nearest !== skyBody) {showAir(nearest);}
    const { x, y, z } = relative(skyBody, eye);
    const r = skyBody.radius;
    eyeAt.value.set(x / r, y / r, z / r);
    // (r - R)(r + R) rather than r² - R², so the camera's height survives the subtraction.
    const radii = Math.hypot(x, y, z) / r;
    eyeOffsets.value.set((radii - 1) * (radii + 1), (radii - top.value) * (radii + top.value));
    const fromHome = relative(home, eye);
    updateClouds(fromHome.x, fromHome.y, fromHome.z);
    toScene(sun.position, disc.position);
    sunDirection.value.copy(disc.position).normalize();
    sunLight.position.copy(sunDirection.value);
    disc.quaternion.copy(camera.quaternion);
}

setSunAngle(startSunAngle);
showAir(home);
