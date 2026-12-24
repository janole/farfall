import { attribute, cameraProjectionMatrix, cameraViewMatrix, float, max, modelWorldMatrix, renderGroup, screenSize, smoothstep, uniform, varying, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { AdditiveBlending, BufferAttribute, BufferGeometry, MeshBasicNodeMaterial } from "three/webgpu";

import { canvas, focalLength } from "./renderer.ts";

// Points of light, such as a landing pad's lamps or the warning lights on a chimney, many in one
// mesh. Each is a round quad as wide as the light or a few pixels, whichever is more, drawn a
// hundredth nearer than it is, so that the coarser ground seen from afar doesn't cover it.

type Float = Node<"float">;

/** One light, its place relative to its mesh's, in metres. */
export interface Lamp {
    at: readonly [number, number, number];
    tint: readonly [number, number, number];
    /** A number of its own that its material's `glow` goes by. */
    beat: number;
}

/** How a mesh of lights looks. */
export interface LampLook {
    /** A light's width in metres, and the least it is drawn at, in CSS pixels. */
    width: number;
    least: number;
    /** The lights fade out between these distances, in metres. */
    seenTo: readonly [number, number];
    /** How bright a light is, from its `beat`. */
    glow: (beat: Float) => Float;
}

const pixelRatio = uniform(1).setGroup(renderGroup);
/** The camera's focal length in CSS pixels. */
const focal = uniform(1).setGroup(renderGroup);

/** Fits the lights to the window; call once per frame. */
export function updateLamps(): void
{
    pixelRatio.value = canvas.width / Math.max(canvas.clientWidth, 1);
    focal.value = focalLength();
}

/** The material of a mesh of lights. */
export function makeLampMaterial({ width: wide, least, seenTo, glow }: LampLook): MeshBasicNodeMaterial
{
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: AdditiveBlending });
    const corner = attribute("corner", "vec2");
    const at = cameraProjectionMatrix.mul(cameraViewMatrix).mul(modelWorldMatrix).mul(vec4(attribute("position", "vec3"), 1)).toVar();
    const width = max(focal.mul(wide).div(at.w.max(1)), least).mul(pixelRatio);
    material.vertexNode = vec4(at.xy.add(corner.mul(width).div(screenSize).mul(at.w)), at.z.mul(1.01), at.w);
    const shown = varying(glow(attribute("beat", "float")).mul(smoothstep(seenTo[1], seenTo[0], at.w)));
    const round = float(1).sub(varying(corner).length()).max(0);
    material.colorNode = vec4(varying(attribute("tint", "vec3")).mul(shown).mul(2.2), smoothstep(0, 0.6, round));
    return material;
}

/** The mesh of some lights. */
export function makeLampGeometry(lamps: readonly Lamp[]): BufferGeometry
{
    const [position, tint] = [new Float32Array(lamps.length * 12), new Float32Array(lamps.length * 12)];
    const [corner, beats] = [new Float32Array(lamps.length * 8), new Float32Array(lamps.length * 4)];
    const indices = new Uint32Array(lamps.length * 6);
    lamps.forEach(({ at, tint: colour, beat }, n) =>
    {
        for (let c = 0; c < 4; c++)
        {
            position.set(at, n * 12 + c * 3);
            tint.set(colour, n * 12 + c * 3);
        }
        corner.set([-1, -1, 1, -1, -1, 1, 1, 1], n * 8);
        beats.fill(beat, n * 4, n * 4 + 4);
        indices.set([0, 1, 2, 2, 1, 3].map(k => k + n * 4), n * 6);
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(position, 3));
    geometry.setAttribute("tint", new BufferAttribute(tint, 3));
    geometry.setAttribute("corner", new BufferAttribute(corner, 2));
    geometry.setAttribute("beat", new BufferAttribute(beats, 1));
    geometry.setIndex(new BufferAttribute(indices, 1));
    return geometry;
}
