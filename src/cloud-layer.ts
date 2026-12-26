import type { Node, RenderTarget } from "three/webgpu";

import { volumeClouds } from "./cloud-pass.ts";
import { features } from "./features.ts";
import type { Planet } from "./system.ts";

// The seam between the clouds and the game: what an implementation of the clouds gives (`CloudLayer`),
// what it is given (`CloudAir`), and the one place that chooses which implementation is in
// (`makeClouds`). The sky (src/sky.ts) makes the layer, keeps it up to date and shades the ground with
// it; the frame (src/frame.ts) draws its passes. Nothing else knows more of the clouds than this file
// says. Another way to draw clouds is another function that takes a CloudAir and returns a CloudLayer,
// chosen here by a switch of its own.
//
// Shader maths on both sides of the seam runs in units of the cloudy body's radius, from its centre.

type Vec3 = Node<"vec3">;
type Float = Node<"float">;

/** What the sky gives the clouds to be lit and seen by, for their shaders. */
export interface CloudAir {
    /** The camera's position. */
    eye: Vec3;
    /** The unit direction to the sun. */
    sun: Vec3;
    /** The sunlight that reaches a point through the air. */
    sunlight: (point: Vec3) => Vec3;
    /** A light, premultiplied by its alpha, at a distance along a ray from the camera, as seen through the air in front of it. */
    seen: (direction: Vec3, distance: Float, light: Vec3, alpha: Float) => Vec3;
    /** How far a ray from the camera goes before it meets the body's sphere; 1000 when it misses. */
    reach: (direction: Vec3) => Float;
}

/**
 * A cloud debug view: off, alpha, march steps, lighting alone, sky against ground, no jitter, the
 * volume against the painting, the history's weight.
 */
export type CloudDebug = "off" | "alpha" | "steps" | "lighting" | "skyground" | "nodither" | "handover" | "history";

/** The clouds' screen passes over one scene target. */
export interface CloudPasses {
    /** Gets the frame ready; call before the scene is drawn, as the ground's shadow may read what this draws. */
    before: (view: CloudDebug) => void;
    /** Draws what `picture` reads; call once the scene is in its target. */
    after: () => void;
    /** The clouds over the scene in linear colours, with the share of the scene's light they let through in alpha, or a debug view. */
    picture: (view: CloudDebug) => Node;
}

/** One implementation of the clouds. */
export interface CloudLayer {
    /** How high above a body's radius the lowest clouds are, in metres. */
    floor: number;
    /** How much sunlight the clouds let through to a point, 1 for all of it; part of every lit object's shader. */
    shadow: (point: Vec3) => Float;
    /** Moves the clouds to another body that has them. */
    show: (body: Planet) => void;
    /** Takes in the camera's offset from the body's centre and the ground's height above the radius under it, in metres; once per frame, before anything is drawn. */
    update: (x: number, y: number, z: number, ground: number) => void;
    /** Forgets earlier frames; call when the view jumps. */
    reset: () => void;
    /** The passes over a scene target, whose size they follow; call once the renderer has started. */
    passes: (scene: RenderTarget) => CloudPasses;
}

/** The game's clouds, or null when the `clouds` feature is off. */
export function makeClouds(air: CloudAir): CloudLayer | null
{
    return features.clouds ? volumeClouds(air) : null;
}
