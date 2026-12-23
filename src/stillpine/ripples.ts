import { dot, float, mx_noise_float, smoothstep, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";

import { createRandom } from "./random.ts";
import { windHeading } from "./spectrum.ts";

// Three bands retain the range of Lake Lab’s five scales. Advect directional
// slope noise to break up crests without regular interference between waves.
// From Stillpine; see README.md.

/** Shading only: their slope, and the mean square of the slope too fine for a pixel `footprint` metres wide. Wind changes patch coverage and energy without resetting phase. */
export function fineRipples(p: Node<"vec2">, footprint: Node<"float">, clock: Node<"float">, wind: number, gust: Node<"float">, seed: number): { slope: Node<"vec2">; variance: Node<"float"> }
{
    const random = createRandom(seed + 733);
    const strength = smoothstep(0.42, 0.82, gust.add((wind - 1) * 0.35)).mul(wind);
    let slope: Node<"vec2"> = vec2(0);
    let lost: Node<"float"> = float(0);
    for (const [i, length] of [0.16, 0.058, 0.016].entries())
    {
        const angle = windHeading() + (i % 2 ? -1 : 1) * (0.18 + random() * 0.56);
        const direction = vec2(Math.cos(angle), Math.sin(angle));
        const across = vec2(-Math.sin(angle), Math.cos(angle));
        const k = 2 * Math.PI / length;
        // Deep water with surface tension ~0.073 N/m and density ~1000 kg/m³.
        const speed = Math.sqrt(9.81 / k + 0.000_073 * k);
        const uv = vec2(dot(p, direction).sub(clock.mul(speed)), dot(p, across).mul(0.45)).div(length);
        const resolved = smoothstep(0.14, 0.6, footprint.div(length)).oneMinus();
        const amplitude = 0.123 * 0.9 ** i;
        slope = slope.add(direction.mul(mx_noise_float(uv).mul(resolved).mul(amplitude)));
        // Mean square of the 2D gradient noise.
        lost = lost.add(resolved.mul(resolved).oneMinus().mul(0.1 * amplitude ** 2));
    }
    return { slope: slope.mul(strength), variance: lost.mul(strength).mul(strength) };
}
