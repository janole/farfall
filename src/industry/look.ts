import { attribute, dot, exp, float, floor, Fn, fract, fwidth, max, mix, normalize, positionGeometry, property, renderGroup, select, sin, smoothstep, step, uniform, varying, vec2, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import type { MeshStandardNodeMaterial } from "three/webgpu";
import { Color, FrontSide, MeshBasicNodeMaterial } from "three/webgpu";

import { clock } from "../clock.ts";
import { color } from "../palette.ts";
import { valueNoise } from "../pixel-noise.ts";
import { trafficFinish } from "../ship-light.ts";
import { daylight, skyFill, sunless, sunUp, upwards } from "../surroundings.ts";
import type { Finish } from "./kit.ts";
import { deadFrom, finishes } from "./kit.ts";

// How works are painted, in TSL: one material for everything, which tells the finishes of
// src/industry/kit.ts apart by vertex. Patterns are measured in metres on the surface and fade out
// as a pixel gets as wide as they are. At night windows light up at random, and the floodlights
// are a glow near the ground, as so many real lights would cost too much.

type Float = Node<"float">;
type Vec2 = Node<"vec2">;

const seconds = uniform(0).setGroup(renderGroup);
const lamplight = uniform(new Color(color("worksLamp")));
const rust = uniform(new Color(color("worksRust")));
const soot = uniform(new Color(color("worksDark")));
const glass = uniform(new Color(color("worksGlass")));

// Worked out with the colour and read by the light after it.
const surfaceNormal = property("vec3", "worksNormal");
const surfaceGlow = property("vec3", "worksGlow");
const surfaceRough = property("float", "worksRough");
const surfaceMetal = property("float", "worksMetal");

/** Sets the time for what moves; call once per frame. */
export function updateLook(): void
{
    seconds.value = clock.play;
}

function hash(p: Vec2): Float
{
    const q = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
    const r = q.add(dot(q, q.yzx.add(33.33)));
    return fract(r.x.add(r.y).mul(r.z));
}

/** A line of a width every `period` metres, 0 to 1, as sharp as a pixel and gone once a pixel is too wide for it. */
function lines(along: Float, period: number, width: number, pixel: Float): Float
{
    const away = fract(along.div(period)).sub(0.5).abs().sub(0.5).abs().mul(period);
    return smoothstep(pixel.add(width / 2), float(width / 2).sub(pixel.mul(0.5)), away).mul(smoothstep(period * 0.6, period * 0.2, pixel));
}

/** The material of works' meshes. */
export function makeWorksMaterial(): MeshStandardNodeMaterial
{
    const material = trafficFinish(0.6, 0.2, 0.65);
    const look = varying(attribute<"vec3">("look", "vec3"));
    const tint = varying(attribute<"vec3">("tint", "vec3"));
    const at = varying(attribute<"vec2">("uv", "vec2"));
    const facing = varying(attribute<"vec3">("normal", "vec3"));
    const inside = varying(positionGeometry);
    material.colorNode = Fn(() =>
    {
        const finish = floor(look.x.add(0.5)).toVar();
        const is = (name: Finish): Float => step(finish.sub(finishes.indexOf(name)).abs(), 0.25);
        const dead = step(deadFrom, look.y).toVar();
        const seed = look.y.sub(dead.mul(deadFrom)).toVar();
        const [u, v, height] = [at.x, at.y, look.z];
        const pixel = max(fwidth(u), fwidth(v)).max(1e-4).toVar();
        const normal = normalize(facing).toVar();
        const upright = dot(normal, upwards).abs().oneMinus().toVar();
        const night = daylight.oneMinus().toVar();

        // Weather: large stains all over, streaks down the walls and dirt from the ground.
        const stains = valueNoise(inside.div(7).add(300), 4096).value.mul(smoothstep(8, 2, pixel)).toVar();
        const streaks = valueNoise(vec3(u.mul(1.7), v.mul(0.09), seed.mul(90)).add(300), 4096).value.mul(upright).mul(smoothstep(0.7, 0.15, pixel)).toVar();
        const worn = stains.mul(0.5).add(streaks.mul(0.7));
        const base = tint.mul(worn.mul(0.2).add(1)).mul(fract(seed.mul(7.3)).mul(0.16).add(0.9)).toVar();
        const rough = float(0.55).add(worn.mul(0.12)).toVar();
        const metal = float(0.15).toVar();
        const glow = vec3(0).toVar();

        const [clad, plain] = [is("cladding"), is("concrete")];
        const ribs = sin(u.mul(2 * Math.PI / 0.9)).mul(smoothstep(0.45, 0.12, pixel));
        base.mulAssign(ribs.mul(0.13).mul(clad).add(1).sub(lines(v, 5.5, 0.1, pixel).mul(0.3).mul(clad)));
        base.mulAssign(lines(v, 3, 0.07, pixel).add(lines(u, 6, 0.07, pixel)).mul(-0.07).add(streaks.mul(0.14)).mul(plain).add(1));
        rough.addAssign(plain.mul(0.35));
        metal.mulAssign(plain.oneMinus());
        base.assign(mix(base, rust, smoothstep(float(0.62).sub(dead.mul(0.5)), 0.95, worn.add(0.3)).mul(0.65).mul(plain.oneMinus())));

        // Hazard bands lean by an eighth of a turn.
        const slant = fract(u.add(v).div(1.8)).sub(0.5).abs().sub(0.25);
        const band = smoothstep(pixel.negate(), pixel, slant.mul(1.8)).mul(smoothstep(1.4, 0.4, pixel));
        base.assign(mix(base, soot, band.mul(is("hazard"))));

        // Panes, their frames, and the rooms behind them that are lit at night.
        const [office, ribbon] = [is("windows"), is("ribbon")];
        const wide = select(office.greaterThan(0.5), float(2.4), float(1.7));
        const pane = vec2(u.div(wide), v.div(3.4)).toVar();
        const cell = fract(pane).sub(0.5).abs();
        const soft = pixel.div(wide).toVar();
        const open = smoothstep(soft.add(0.4), float(0.4).sub(soft), cell.x).mul(mix(float(1), smoothstep(soft.add(0.29), float(0.29).sub(soft), cell.y), office));
        const share = select(office.greaterThan(0.5), float(0.46), float(0.8));
        const shown = mix(share, open, smoothstep(0.55, 0.2, soft)).mul(office.add(ribbon)).toVar();
        const room = floor(vec2(select(office.greaterThan(0.5), pane.x, pane.x.div(5)), select(office.greaterThan(0.5), pane.y, float(0)))).add(seed.mul(711));
        const chance = hash(room);
        const awake = mix(float(0.42), smoothstep(0.5, 0.56, chance), smoothstep(1.5, 0.4, soft)).mul(dead.oneMinus());
        base.assign(mix(base, glass.mul(0.8), shown));
        rough.assign(mix(rough, 0.12, shown));
        metal.assign(mix(metal, 0.65, shown));
        glow.addAssign(lamplight.mul(shown).mul(awake).mul(fract(chance.mul(37)).mul(0.9).add(0.5)).mul(night.mul(1.5).add(0.02)));

        // Heaps of ore are lumpy and rough.
        const ore = is("ore").toVar();
        const lumps = valueNoise(inside.div(1.3).add(300), 4096);
        const grain = smoothstep(1.2, 0.3, pixel).mul(ore).toVar();
        normal.assign(normalize(normal.sub(lumps.slope.mul(grain.mul(0.22))).sub(valueNoise(inside.div(5).add(300), 4096).slope.mul(ore.mul(0.16)))));
        base.mulAssign(lumps.value.mul(grain).mul(0.3).add(1));
        rough.assign(mix(rough, 1, ore));
        metal.mulAssign(ore.oneMinus());

        const pool = is("pool").toVar();
        const ripples = valueNoise(vec3(u.div(3), v.div(3), seconds.mul(0.25)).add(300), 4096);
        normal.assign(normalize(normal.add(ripples.slope.mul(pool.mul(0.02)))));
        rough.assign(mix(rough, 0.08, pool));
        base.mulAssign(ripples.value.mul(pool).mul(0.12).add(1));

        glow.addAssign(tint.mul(is("glow")).mul(dead.oneMinus()).mul(night.mul(2.6).add(0.25)));
        const flicker = valueNoise(vec3(u.mul(0.9), v.mul(0.35).sub(seconds.mul(3.2)), seconds.mul(0.8)).add(300), 4096).value;
        const flame = is("flame").toVar();
        glow.addAssign(mix(tint, vec3(1, 0.75, 0.35), flicker.mul(0.5).add(0.4)).mul(flame).mul(flicker.mul(1.2).add(2.6)));
        base.mulAssign(flame.oneMinus());

        // Less sky reaches down between the buildings, and there the floodlights are at night.
        const low = exp(height.max(0).div(-9)).toVar();
        const shade = float(1).sub(low.mul(0.32));
        base.mulAssign(shade);
        glow.addAssign(base.mul(skyFill).mul(daylight));
        glow.addAssign(base.mul(lamplight).mul(night).mul(dead.oneMinus()).mul(low.mul(0.5).add(exp(height.max(0).div(-40)).mul(0.07))).mul(stains.mul(0.6).add(0.9)));

        surfaceNormal.assign(sunless(normal, sunUp).normalize());
        surfaceGlow.assign(glow);
        surfaceRough.assign(rough.clamp(0.05, 1));
        surfaceMetal.assign(metal);
        return base;
    })();
    material.normalNode = surfaceNormal;
    material.emissiveNode = surfaceGlow;
    material.roughnessNode = surfaceRough;
    material.metalnessNode = surfaceMetal;
    return material;
}

/** The material of the meshes that only cast works' shadows. */
export function makeCastMaterial(): MeshBasicNodeMaterial
{
    // Three.js casts from the sides away from the light, which stand on the ground here and leave a gap.
    return new MeshBasicNodeMaterial({ shadowSide: FrontSide });
}
