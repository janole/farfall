import { exp, float, fract, renderGroup, uniform } from "three/tsl";
import type { MeshBasicNodeMaterial } from "three/webgpu";
import { Color, Mesh } from "three/webgpu";

import { clock } from "../clock.ts";
import { deliver } from "../deliveries.ts";
import { makeLampGeometry, makeLampMaterial } from "../lamps.ts";
import { eye } from "../origin.ts";
import { color } from "../palette.ts";
import { scene } from "../renderer.ts";
import type { Planet } from "../system.ts";
import { relative, sun } from "../system.ts";
import type { Body, WorldVec } from "../world.ts";
import { addBody, removeBody } from "../world.ts";
import type { PadGround, PadLight } from "./pads.ts";
import { overPad, padRadiiAway } from "./pads.ts";
import { unit } from "./sites.ts";

// The landing pads round the ship, the `landingPads` feature: their lights, and what happens when
// the ship lands on one. The pads come with the finest chart of roads and streets
// (src/settlements/ground-cover.ts), which also paints them and floods them with light at night. A
// pad has a ring of lights round it and a row that leads in from where ships come, along which a
// flash runs towards the pad; they burn by day too, fainter. Where nobody lives any more the lamps
// are out. Coming to rest on a pad is the arrival at its settlement and makes the delivery.

/** A pad as the chart's worker hands it over. */
export interface Pad extends PadGround
{
    name: string;
    /** None where nobody lives any more. */
    lights: readonly PadLight[];
}

/** A pad as the checks see it. */
export interface PadInfo {
    site: number;
    name: string;
    radius: number;
    lit: boolean;
    /** From the ship to its middle, in metres. */
    distance: number;
}

/** A light's width in metres, and the least it is drawn at, in CSS pixels. */
const lamp = { width: 1.1, least: 3.2 } as const;
/** How high a light stands above the ground, in metres. */
const stands = 0.6;
/** The lights fade out between these distances, in metres. */
const seenTo = [4500, 9000] as const;
/** Seconds between two flashes along a row. */
const flashEvery = 1.6;
/** How bright the lights burn by day, as a share of the night's. */
const byDay = 0.45;

const flash = uniform(0).setGroup(renderGroup);
const strength = uniform(1).setGroup(renderGroup);

function makePadLamps(): MeshBasicNodeMaterial
{
    return makeLampMaterial({ ...lamp, seenTo, glow: along =>
    {
        // The flash dies away behind its head; lights round the pad have no place in the row.
        const behind = fract(flash.sub(along.mul(0.8)));
        return along.lessThan(0).select(float(1), exp(behind.mul(-9)).mul(2.4).add(0.55)).mul(strength);
    } });
}

let material: MeshBasicNodeMaterial | null = null;
let near: { planet: Planet; pads: readonly Pad[] } | null = null;
let drawn: { mesh: Mesh; body: Body } | null = null;
/** The site whose pad the ship is resting on. */
let restingAt: number | null = null;

function clear(): void
{
    if (!drawn) {return;}
    scene.remove(drawn.mesh);
    removeBody(drawn.body);
    drawn.mesh.geometry.dispose();
    drawn = null;
}

/** Takes over the pads round the camera, as they come with a new chart. */
export function setPads(planet: Planet, pads: readonly Pad[]): void
{
    near = { planet, pads };
    clear();
    const lights = pads.flatMap(pad => pad.lights);
    const [first] = lights;
    if (!first) {return;}
    // All in one mesh, measured from the first light so that 32 bits hold them exactly enough.
    const anchor = first.position;
    const [ring, row] = [new Color(color("padRing")), new Color(color("padRow"))];
    const geometry = makeLampGeometry(lights.map(({ position: at, along }) =>
    {
        const { r, g, b } = along === null ? ring : row;
        const [x, y, z] = unit(at);
        return { at: [at.x - anchor.x + x * stands, at.y - anchor.y + y * stands, at.z - anchor.z + z * stands], tint: [r, g, b], beat: along ?? -1 };
    }));
    material ??= makePadLamps();
    const mesh = Object.assign(new Mesh(geometry, material), { frustumCulled: false, renderOrder: 4 });
    scene.add(mesh);
    drawn = { mesh, body: addBody(mesh, worldOf(planet, anchor)) };
}

function worldOf({ position }: Planet, { x, y, z }: WorldVec): WorldVec
{
    return { x: position.x + x, y: position.y + y, z: position.z + z };
}

/** Sets the lights for the camera's place and the scene's time; call once per frame before bodies are placed. */
export function updatePadLights(): void
{
    if (!near || !drawn) {return;}
    flash.value = clock.play / flashEvery % 1;
    const [up, light] = [unit(relative(near.planet, eye)), unit(relative(near.planet, sun.position))];
    const sunHeight = up[0] * light[0] + up[1] * light[1] + up[2] * light[2];
    const dark = Math.min(1, Math.max(0, (0.12 - sunHeight) / 0.2));
    strength.value = byDay + (1 - byDay) * dark;
}

/** Makes the delivery once the ship has come to rest on a pad; returns what to tell the pilot, once per landing, else null. */
export function arriveAtPad(position: WorldVec, landed: boolean): string | null
{
    if (!landed || !near)
    {
        restingAt = null;
        return null;
    }
    const { planet, pads } = near;
    const at = relative(planet, position);
    const pad = pads.find(each => overPad(each, planet.radius, at));
    if (!pad || pad.site === restingAt) {return null;}
    restingAt = pad.site;
    const isNew = deliver({ site: pad.site, body: planet.name, pad: pad.name, at: Date.now() });
    return `${isNew ? "DELIVERED" : "LANDED"} · ${pad.name.toUpperCase()}`;
}

/** How far along the ground a world position is from the middle of the nearest pad, in the pad's radii; Infinity without one around. */
export function nearestPad(position: WorldVec): number
{
    if (!near) {return Infinity;}
    const { planet, pads } = near;
    const at = relative(planet, position);
    return Math.min(...pads.map(pad => padRadiiAway(pad, planet.radius, at)));
}

/** The pads round the ship, nearest first, for the checks. */
export function listPads(position: WorldVec): PadInfo[]
{
    if (!near) {return [];}
    const { planet: { radius: planetRadius }, planet, pads } = near;
    const { x, y, z } = relative(planet, position);
    return pads.map(({ site, name, radius, lights, at, height }) =>
    {
        const r = planetRadius + height;
        return { site, name, radius, lit: lights.length > 0, distance: Math.hypot(at[0] * r - x, at[1] * r - y, at[2] * r - z) };
    }).sort((a, b) => a.distance - b.distance);
}
