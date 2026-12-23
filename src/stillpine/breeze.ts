import { dot, sin, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";

// One breeze for grass, trees and water. Short surface waves run at their own speed while gusts
// follow the longer wave in the grass. From Stillpine; see README.md.

/** Spatial phase in radians per metre along x and z, and phase rate in radians per second. */
export const breeze = { x: 1.7, z: 0.82, rate: 2.2 };

/** How far the breeze bends what grows at a place (metres on the ground), about -1.3 to 1.3; `size` stretches it for bigger, slower plants. */
export function sway(place: Node<"vec2">, clock: Node<"float">, size: number): Node<"float">
{
    const phase = dot(place, vec2(breeze.x, breeze.z)).div(size);
    const time = clock.div(Math.sqrt(size));
    return sin(phase.sub(time.mul(breeze.rate))).add(sin(phase.mul(4.6).sub(time.mul(4.3))).mul(0.27));
}
