import { cos, dot, float, mx_noise_float, sin, smoothstep, vec2, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

import { breeze } from "./breeze.ts";
import { fineRipples } from "./ripples.ts";
import { waveAmplitudes, waveModes } from "./spectrum.ts";

// A wind-ruffled water surface as the slope of its waves, for shading: twelve waves of a
// short-fetch wind sea with crests that sharpen and crowd, fine ripples under the gusts, and what a
// pixel is too coarse to show handed on as roughness. From Stillpine; see README.md.

type Float = Node<"float">;
type Vec2 = Node<"vec2">;
type Vec3 = Node<"vec3">;

/** What kind of water: its wind (1 is 4 m/s), the open water upwind in metres, and a seed. */
export interface WaterBody {
    wind: number;
    fetch: number;
    seed: number;
}

/** Where a pixel is on the water, and how much of it it covers. */
export interface WaterPixel {
    /** Metres on a plane that lies still. */
    place: Vec2;
    /** How the place changes to the next pixel across and down. */
    across: Vec2;
    down: Vec2;
    clock: Float;
    /** How much longer than the body's own its waves are here; they keep their steepness. */
    scale: Float;
    /** How much of the waves there is, 0 to 1. */
    gain: Float;
}

/** The normal of the water in its plane's frame (y up), and the mean square of the slopes too fine to be in it. */
export function waterSurface({ wind, fetch, seed }: WaterBody, { place, across, down, clock, scale, gain }: WaterPixel): { normal: Vec3; variance: Float }
{
    // Longer waves of the same steepness: everything scales, and time with the root of it.
    const p = place.div(scale).toVar();
    const time = clock.div(scale.sqrt()).toVar();
    const [dx, dy] = [across.div(scale).toVar(), down.div(scale).toVar()];
    const footprint = dx.length().max(dy.length()).toVar();

    const drift = vec2(breeze.x, breeze.z).mul(time.mul(breeze.rate / (breeze.x ** 2 + breeze.z ** 2)));
    const moving = p.sub(drift).toVar();
    const patches = mx_noise_float(moving.mul(0.14));
    const lanes = moving.mul(vec2(0.38, 1.1));
    const streaks = mx_noise_float(lanes).mul(smoothstep(0.45, 1.4, footprint).oneMinus());
    const gust = smoothstep(-0.55, 0.55, patches.add(streaks.mul(0.62))).toVar();

    const modes = waveModes(seed, fetch);
    const amplitudes = waveAmplitudes(modes, wind, fetch);
    const envelope = gust.mul(0.8).add(0.3).mul(gain).toVar();
    // Slightly bend crests in world space to break up regular interference diamonds.
    const sample = p.add(vec2(mx_noise_float(p), mx_noise_float(p.add(17.3))).mul(0.085)).toVar();
    const slope = vec2(0).toVar();
    const stretch = vec4(0).toVar();
    const lost = float(0).toVar();
    for (const [i, { k, angle, omega, phase }] of modes.entries())
    {
        const height = amplitudes[i] ?? 0;
        const d = vec2(Math.cos(angle), Math.sin(angle));
        const theta = dot(sample, d).mul(k * Math.sign(height)).add(phase).sub(time.mul(omega)).toVar();
        // A pixel looking along a crest may span several bent crests, so its whole width counts for some.
        const turned = dot(dx, d).abs().add(dot(dy, d).abs()).max(footprint.mul(0.45)).mul(k);
        const resolved = smoothstep(0.7, 2.8, turned).oneMinus().toVar();
        const steep = Math.abs(height) * k;
        const ak = resolved.mul(envelope).mul(steep).toVar();
        slope.addAssign(d.mul(ak).mul(cos(theta)).mul(Math.sign(height)));
        stretch.addAssign(vec4(d.mul(d.x), d.mul(d.y)).mul(ak).mul(sin(theta)));
        lost.addAssign(resolved.mul(resolved).oneMinus().mul(steep ** 2 / 4));
    }
    const tx = vec3(stretch.x.oneMinus(), slope.x, stretch.y.negate());
    const tz = vec3(stretch.z.negate(), slope.y, stretch.w.oneMinus());
    const base = tz.cross(tx).normalize().toVar();
    const fine = fineRipples(p, footprint, time, wind, gust, seed);
    const normal = base.add(vec3(fine.slope.x, 0, fine.slope.y).mul(base.y).mul(gain)).normalize();
    return { normal, variance: lost.mul(envelope).mul(envelope).add(fine.variance.mul(gain).mul(gain)) };
}

/** The share of the sky a reflected ray sees over a bank that stands `bank` high (the sine of its height), softened by the ripples too fine to see. */
export function skyOverBank(rise: Float, bank: Float, variance: Float): Float
{
    // A mirror doubles the slope's angle; the smoothstep's own variance is its width squared over 20.
    const half = variance.mul(10).add(0.045 ** 2).sqrt().toVar();
    return smoothstep(bank.sub(half), bank.add(half), rise);
}

