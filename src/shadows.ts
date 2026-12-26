import { CSMShadowNode } from "three/addons/csm/CSMShadowNode.js";
import type { DirectionalLight } from "three/webgpu";
import { Matrix4, Vector3 } from "three/webgpu";

import { features } from "./features.ts";
import { eye } from "./origin.ts";
import { camera } from "./renderer.ts";

// The sun's shadows near the camera, the `groundShadows` feature: three cascades of shadow maps
// over the first few hundred metres of the view. Only what is on the shadow layer is drawn into
// them, by casters of its own that the camera doesn't see, as things out of view cast shadows into
// it. The ground, scattered objects and buildings receive them. With nothing near to cast any they are
// neither drawn nor shown.

/** The layer of the objects that only cast shadows. */
export const shadowLayer = 1;
/** How far from the camera shadows are seen, in metres. */
const shadowReach = 650;
/** How far towards the sun outside the view something can still cast a shadow into it, in metres. */
const sunMargin = 400;
const mapSize = 2048;

/** What a cascade has of a light. */
type Cascade = Pick<DirectionalLight, "position" | "shadow" | "target" | "updateMatrixWorld">;

const facing = new Matrix4();
/** As three.js turns its cascades. */
const up = new Vector3(0, 1, 0);
const [across, along, back] = [new Vector3(), new Vector3(), new Vector3()];

/**
 * three.js moves each cascade by whole texels, so that shadows' edges hold still while the view
 * moves, but counts them from the scene's origin, which here moves with the camera. This counts
 * them from the world's.
 */
class WorldCascades extends CSMShadowNode
{
    override updateBefore(frame: Parameters<CSMShadowNode["updateBefore"]>[0]): boolean | undefined
    {
        const updated = super.updateBefore(frame);
        const light = this.light as unknown as Cascade;
        facing.lookAt(light.position, light.target.position, up).extractBasis(across, along, back);
        for (const cascade of this.lights as unknown as Cascade[])
        {
            const { camera: seen, mapSize: size } = cascade.shadow;
            for (const [axis, texel] of [[across, (seen.right - seen.left) / size.width], [along, (seen.top - seen.bottom) / size.height]] as const)
            {
                const over = (eye.x * axis.x + eye.y * axis.y + eye.z * axis.z) % texel;
                cascade.position.addScaledVector(axis, -over);
                cascade.target.position.addScaledVector(axis, -over);
            }
            cascade.updateMatrixWorld();
            cascade.target.updateMatrixWorld();
        }
        return updated;
    }
}

let cascades: WorldCascades | null = null;
/** The camera's shape the cascades fit. */
let fitted = { aspect: 0, fov: 0 };
let asked = false;

/** Gives the sun's light its shadows; call once, before anything is drawn. */
export function castShadows(light: DirectionalLight): void
{
    if (!features.scatter && !features.industry || !features.groundShadows) {return;}
    light.castShadow = true;
    const { shadow } = light;
    shadow.mapSize.set(mapSize, mapSize);
    shadow.camera.near = 0.5;
    shadow.camera.far = 4 * (shadowReach + sunMargin);
    shadow.camera.layers.set(shadowLayer);
    shadow.bias = -0.15 / shadow.camera.far;
    shadow.normalBias = 0.12;
    cascades = new WorldCascades(light, { cascades: 3, maxFar: shadowReach, lightMargin: sunMargin, mode: "practical" });
    // Neighbouring cascades blend, and the last one fades out.
    cascades.fade = true;
    Object.assign(shadow, { shadowNode: cascades });
}

/** Has the frame to come drawn with shadows; whatever has a caster near the camera calls it each frame. */
export function askForShadows(): void
{
    asked = true;
}

/** Turns the shadows on or off for the frame to come, as was asked, and fits them to the window; call once per frame after everything that casts any. */
export function updateShadows(): void
{
    const on = asked;
    asked = false;
    if (!cascades || cascades.lights.length === 0) {return;}
    if (fitted.aspect !== camera.aspect || fitted.fov !== camera.fov)
    {
        fitted = { aspect: camera.aspect, fov: camera.fov };
        cascades.updateFrustums();
    }
    for (const { shadow } of cascades.lights as unknown as Cascade[])
    {
        shadow.autoUpdate = on;
        shadow.intensity = on ? 1 : 0;
    }
}
