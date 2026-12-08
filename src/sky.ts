import { exp, float, Fn, Loop, luminance, max, min, mix, output, positionWorld, renderGroup, smoothstep, sqrt, uniform, uv, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { BackSide, Color, CustomBlending, DirectionalLight, HemisphereLight, Mesh, MeshBasicNodeMaterial, OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, SphereGeometry, Vector2, Vector3 } from "three/webgpu";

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

/** The light scattered towards the camera along a view ray up to tMax, and the share of light behind that gets through. */
function scatter(direction: Vec3, tMax: Float, steps: number, sunSteps: number): { light: Vec3; through: Vec3 }
{
    const b = eyeAt.dot(direction);
    const reach = sqrt(max(b.mul(b).sub(eyeOffsets.y), 0));
    const start = max(b.negate().sub(reach), 0);
    const span = max(min(b.negate().add(reach), tMax).sub(start), 0);
    const depthR = float(0).toVar();
    const depthM = float(0).toVar();
    const lightR = vec3(0).toVar();
    const lightM = vec3(0).toVar();
    Loop(steps, ({ i }) =>
    {
        // Steps bunch up near the camera, where the air is densest on a ray from the ground.
        const s = float(i).add(0.5).div(steps);
        const ds = span.mul(s).mul(2 / steps);
        const point = eyeAt.add(direction.mul(start.add(span.mul(s).mul(s))));
        const air = density(point);
        depthR.addAssign(air.r.mul(ds));
        depthM.addAssign(air.m.mul(ds));
        const sun = towardsSun(point, sunSteps);
        const reaching = exp(extinction(depthR.add(sun.r), depthM.add(sun.m)).negate());
        lightR.addAssign(reaching.mul(air.r.mul(ds)));
        lightM.addAssign(reaching.mul(air.m.mul(ds)));
    });
    const mu = direction.dot(sunDirection);
    const phaseR = mu.mul(mu).add(1).mul(3 / (16 * Math.PI));
    const g2 = mieShape * mieShape;
    const phaseM = float(3 * (1 - g2) / (8 * Math.PI * (2 + g2))).mul(mu.mul(mu).add(1)).div(max(mu.mul(-2 * mieShape).add(1 + g2), 1e-4).pow(1.5));
    const light = lightR.mul(rayleigh).mul(phaseR).add(lightM.mul(phaseM.mul(mie))).mul(sunPower);
    return { light, through: exp(extinction(depthR, depthM).negate()) };
}

// Light scattered towards the eye, squeezed into 0-1.
function exposed(light: Vec3): Vec3
{
    return vec3(1).sub(exp(light.negate()));
}

// The shell: back faces only, so it shows from inside and, from outside, beyond the planet's edge.
const skyMaterial = new MeshBasicNodeMaterial({ side: BackSide, transparent: true, depthWrite: false, fog: false });
skyMaterial.blending = CustomBlending;
skyMaterial.blendSrc = OneFactor;
skyMaterial.blendDst = OneMinusSrcAlphaFactor;
skyMaterial.colorNode = Fn(() =>
{
    const direction = positionWorld.normalize();
    // Stop at the ground, or the sky would be lit through the planet where terrain dips below the radius.
    const b = eyeAt.dot(direction);
    const ground = b.mul(b).sub(eyeOffsets.x);
    const hit = b.negate().sub(sqrt(max(ground, 0)));
    const tMax = ground.greaterThan(0).and(hit.greaterThan(0)).select(hit, 1e3);
    const { light, through } = scatter(direction, tMax, 12, 4);
    const sky = exposed(light);
    const veil = max(float(1).sub(through.dot(vec3(1 / 3))), smoothstep(0.004, 0.04, luminance(sky)));
    return vec4(sky, veil);
})();
const shell = new Mesh(new SphereGeometry(planetRadius * top * 1.01, 128, 64), skyMaterial);
shell.frustumCulled = false;
shell.renderOrder = 1;
scene.add(shell);
addBody(shell, home.position);

const sunColour = uniform(new Color(color("sunlight")));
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

/** Haze and sun shadow for every lit object; the scene's fog node. */
const haze = Fn(() =>
{
    const offset = positionWorld.div(planetRadius);
    const distance = offset.length();
    const { light, through } = scatter(offset.div(distance), distance, 6, 3);
    const sun = towardsSun(eyeAt.add(offset), 3);
    const sunlit = mix(float(shadowFloor), float(1), exp(extinction(sun.r, sun.m).negate()));
    // A screen blend: as if ground and haze went through the same exposure curve, so bright ground doesn't clip.
    const veil = exposed(light);
    return vec4(output.rgb.mul(sunlit).mul(through).mul(vec3(1).sub(veil)).add(veil), output.a);
})();

const sunLight = new DirectionalLight(color("sunlight"), 3);
scene.add(sunLight, sunLight.target, new HemisphereLight(color("spaceFill"), color("space"), 2));

let sunAngle = startSunAngle;
let atmosphereOn = true;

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
    shell.visible = on;
    Object.assign(scene, { fogNode: on ? haze : null });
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
    toScene(sun.position, disc.position);
    sunDirection.value.copy(disc.position).normalize();
    sunLight.position.copy(sunDirection.value);
    disc.quaternion.copy(camera.quaternion);
}

setSunAngle(startSunAngle);
setAtmosphere(true);
