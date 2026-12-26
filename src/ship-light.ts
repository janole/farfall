import { diffuseColor, Fn, materialColor, materialEnvIntensity, mix, normalView, positionViewDirection, renderGroup, smoothstep, uniform, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { Color, Group, MathUtils, MeshStandardNodeMaterial, SpotLight, Vector3 } from "three/webgpu";

import type { Role } from "./palette.ts";
import { color } from "./palette.ts";
import type { Planet } from "./system.ts";
import { relative, sun } from "./system.ts";
import type { SurfaceKind } from "./terrain.ts";
import type { WorldVec } from "./world.ts";

// One analytical environment map for the fleet. Only ships sample it, so it costs no scene
// capture and adds no light to the terrain.
const up = uniform(new Vector3()).setGroup(renderGroup);
const light = uniform(new Vector3()).setGroup(renderGroup);
const horizon = uniform(0).setGroup(renderGroup);
const sky = uniform(new Color()).setGroup(renderGroup);
const ground = uniform(new Color()).setGroup(renderGroup);
const limb = uniform(new Color()).setGroup(renderGroup);
const sunColour = uniform(new Color(color("sunlight")));
const fill = uniform(new Color(color("dust")));
const radial = new Vector3();
const sunlight = new Vector3();
let lastBody: Planet | undefined;
let lastAir = false;

/**
 * A soft forward light on the flown ship, lit only where the sun is down. It falls off with
 * distance, so it shows on the ground in low flight and barely on traffic a few hundred metres off.
 */
const headlight = new SpotLight(color("sunlight"), 0, 3000, 0.5, 1, 2);
headlight.position.set(0, 0, -5);
headlight.target.position.set(0, 0, -100);
const headlightPower = 8000;
/** Carries the headlight at the ship's pose, but not in the ship's model: hiding a light with it would have every material compiled anew. */
export const headlightMount = new Group().add(headlight, headlight.target);

/** Turns the headlight off, as with the ship destroyed, or on again. */
export function switchHeadlight(on: boolean): void
{
    headlight.color.set(on ? color("sunlight") : 0);
}

/** What the hull mirrors by kind of body: the ground below and the sky by day. */
const reflected: Record<SurfaceKind, { below: Role; above: Role }> = {
    earth: { below: "seaSky", above: "shipSky" },
    moon: { below: "moonHighland", above: "shipSky" },
    desert: { below: "desertSand", above: "desertDust" },
    ice: { below: "iceSheet", above: "shipSky" },
    volcanic: { below: "basaltPale", above: "sulphur" },
    gas: { below: "giantCream", above: "spaceFill" },
};

/** Refreshes the reflected colours when the local horizon, sunlight or atmosphere changes. */
export function updateShipLight(body: Planet, position: WorldVec, air: boolean): void
{
    const { x, y, z } = relative(body, position);
    const distance = radial.set(x, y, z).length();
    radial.normalize();
    sunlight.subVectors(sun.position, position).normalize();
    const radius = Math.min(1, body.radius / distance);
    const edge = -Math.sqrt(1 - radius * radius);
    if (body === lastBody && air === lastAir && Math.abs(horizon.value - edge) < 0.003
        && radial.distanceToSquared(up.value) < 0.00001 && sunlight.distanceToSquared(light.value) < 0.00001) {return;}

    lastBody = body;
    lastAir = air;
    up.value.copy(radial);
    light.value.copy(sunlight);
    horizon.value = edge;
    const elevation = sunlight.dot(radial);
    const day = MathUtils.smoothstep(elevation, -0.2, 0.25);
    headlight.intensity = headlightPower * (1 - MathUtils.smoothstep(elevation, -0.15, 0.05));
    const atmosphere = air && body.atmosphere;
    const haze = atmosphere ? 1 - MathUtils.smoothstep(distance - body.radius, 0, atmosphere.top * 0.6) : 0;
    const { below, above } = reflected[body.terrain.kind];
    sky.value.set(color("spaceFill")).lerp(new Color(color(above)), haze * day);
    ground.value.set(color(below));
    if (body.terrain.kind === "earth") {ground.value.lerp(new Color(color("grassland")), haze * 0.7);}
    ground.value.multiplyScalar(radius * day * 0.6);
    limb.value.set(color("cloudGold")).lerp(new Color(color("cloud")), MathUtils.smoothstep(elevation, 0, 0.4))
        .multiplyScalar(radius * day * (atmosphere ? 0.85 : 0.2));
}

// Standard materials ask for the reflection direction at surface roughness and the normal at
// maximum blur for diffuse light. Broaden the bright limb and sun as the finish gets rougher.
const environment = Fn(builder =>
{
    const context = builder.context as { getUV: () => Node<"vec3">; getTextureLevel: () => Node<"float"> };
    const direction = context.getUV();
    const blur = context.getTextureLevel().pow(2);
    const height = direction.dot(up).sub(horizon);
    const width = blur.mul(0.55).add(0.035);
    const background = mix(ground, sky, smoothstep(width.negate(), width, height));
    const band = smoothstep(0, width.mul(2), height.abs()).oneMinus().mul(blur.mul(0.9).oneMinus());
    const glint = direction.dot(light).max(0).pow(mix(64, 4, blur)).mul(blur.mul(18).add(1).reciprocal());
    // A soft strip of starlight keeps polished surfaces legible far from a planet.
    const latitude = direction.dot(vec3(0.3, 0.9, 0.3).normalize()).abs();
    const stars = smoothstep(0, blur.mul(0.4).add(0.16), latitude).oneMinus().mul(blur.mul(12).add(1).reciprocal());
    return background.add(limb.mul(band)).add(sunColour.mul(glint.mul(2))).add(fill.mul(stars.mul(0.6)));
});

const rim = normalView.dot(positionViewDirection).clamp().oneMinus().pow(4);

/** A reflective ship finish with a cool grazing highlight tinted by the paint. */
export function shipFinish(role: Role, roughness: number, metalness: number): MeshStandardNodeMaterial
{
    const material = new MeshStandardNodeMaterial({ color: color(role), roughness, metalness });
    material.envNode = environment();
    material.emissiveNode = mix(materialColor.rgb, fill, 0.22).mul(rim.mul(0.22));
    return material;
}

/**
 * The same finish for structures coloured per instance. `glow` scales the reflected surroundings and
 * the rim together, so one object can be made darker (a derelict) without touching the rest.
 */
export function trafficFinish(roughness: number, metalness: number, glow = 1): MeshStandardNodeMaterial
{
    const material = new MeshStandardNodeMaterial({ roughness, metalness });
    material.envNode = environment();
    material.envMapIntensity = glow;
    material.emissiveNode = mix(diffuseColor.rgb, fill, 0.22).mul(rim.mul(materialEnvIntensity.mul(0.22)));
    return material;
}
