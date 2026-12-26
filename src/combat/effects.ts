import type { Color } from "three/webgpu";
import { Matrix4, Quaternion, Vector3 } from "three/webgpu";

import { eye } from "../origin.ts";
import type { Role } from "../palette.ts";
import { samplePose } from "../routes.ts";
import { flying, roster } from "../traffic-roster.ts";
import type { WorldVec } from "../world.ts";
import type { TimedEvent } from "./combat.ts";
import { inFlight, isDown, ownId } from "./combat.ts";
import { chunks, lightOf, lightUp, puffs, puffShape, shields, startEffectLook, streakLights } from "./effect-look.ts";
import type { Pose } from "./hulls.ts";
import { hulls, ownBoxes, reachOf } from "./hulls.ts";

// What a fight looks like. Every event leaves some particles behind, each a function of the time
// since: sparks, fire, smoke, glows, rings, debris and lit shields. Their places are kept in the
// world in 64 bits, and once a frame all of them, with the shots, missiles and flares in flight, are
// written into the few meshes of src/combat/effect-look.ts relative to the camera. Chance comes from
// a counter, so a fight looks the same each time it goes the same way.

/** What becomes of one particle. */
interface Particle {
    type: "spark" | "beam" | "chunk" | keyof typeof puffShape;
    born: number;
    life: number;
    at: Vector3;
    velocity: Vector3;
    /** How quickly it loses its speed against the motion of what it came from, per second. */
    drag: number;
    /** The motion it slows down to. */
    drift: Vector3;
    /** Its size at the start and the end, in metres; for sparks and beams the width in pixels. */
    size: number;
    grown: number;
    strength: number;
    tint: Color;
    seed: number;
}

/** A shield lit up at a hit. */
interface Bubble {
    id: number;
    born: number;
    /** The way to the hit in the ship's own frame. */
    touch: Vector3;
}

const mostParticles = 2400;
let particles: Particle[] = [];
let bubbles: Bubble[] = [];
/** The brightest flash of late. */
let flash = { at: new Vector3(), velocity: new Vector3(), born: -Infinity, life: 1, strength: 0 };

let counter = 0;
/** The next number from 0 to 1. */
function chance(): number
{
    counter = (counter + 1) % 100_000;
    const x = Math.sin(counter * 78.233) * 43_758.5453;
    return x - Math.floor(x);
}

/** A direction at random, or within the half that a normal points to. */
function anyWay(normal?: Vector3): Vector3
{
    const y = 2 * chance() - 1;
    const angle = 2 * Math.PI * chance();
    const out = Math.sqrt(1 - y * y);
    const way = new Vector3(out * Math.cos(angle), y, out * Math.sin(angle));
    if (normal && way.dot(normal) < 0) {way.negate();}
    return way;
}

const still = new Vector3();

function add(type: Particle["type"], born: number, life: number, at: Vector3, role: Role, rest: Partial<Particle> = {}): void
{
    if (particles.length >= mostParticles) {return;}
    particles.push({ type, born, life, at: at.clone(), velocity: still, drag: 0, drift: still, size: 1, grown: 1, strength: 1, tint: lightOf(role), seed: chance(), ...rest });
}

function sparks(count: number, time: number, at: Vector3, normal: Vector3 | undefined, drift: Vector3, speed: number, role: Role, life = 0.5, width = 1.8): void
{
    for (let i = 0; i < count; i++)
    {
        const way = anyWay(normal);
        if (normal) {way.addScaledVector(normal, 0.6).normalize();}
        add("spark", time, life * (0.4 + 0.6 * chance()), at, role, { velocity: way.multiplyScalar(speed * (0.25 + 0.75 * chance())), drag: 1.8, drift, size: width, strength: 3 });
    }
}

/** An explosion for something of a radius in metres. */
function explode(time: number, at: Vector3, velocity: Vector3, reach: number, debris: number): void
{
    // Large ones burn slower.
    const slow = Math.sqrt(reach / 8);
    add("glow", time, 0.22 * slow, at, "fireHot", { drift: velocity, size: reach * 5.5, grown: reach * 3, strength: 4 });
    add("glow", time, 0.9 * slow, at, "fire", { drift: velocity, size: reach * 5, grown: reach * 3.5, strength: 1 });
    add("ring", time, 0.75 * slow, at, "fire", { drift: velocity, size: reach * 0.6, grown: reach * 6, strength: 0.5 });
    for (let i = 0; i < 20; i++)
    {
        const way = anyWay();
        const from = at.clone().addScaledVector(way, reach * 0.6 * chance());
        add("fire", time + 0.12 * slow * chance(), (0.9 + 1.3 * chance()) * slow, from, "burntSmoke",
            { velocity: way.multiplyScalar(reach * (1 + 3 * chance()) / slow), drag: 2.2, drift: velocity, size: reach * (0.5 + 0.4 * chance()), grown: reach * (1.4 + 1.2 * chance()), strength: 0.95 });
    }
    sparks(36, time, at, undefined, velocity, reach * 16 / slow, "fire", 1.3 * slow, 2.2);
    for (let i = 0; i < debris; i++)
    {
        const way = anyWay();
        add("chunk", time, (2.5 + 3 * chance()) * slow, at.clone().addScaledVector(way, reach * 0.3), i % 3 === 0 ? "shipDark" : "shipMetal",
            { velocity: way.multiplyScalar(reach * (1 + 4 * chance()) / slow), drag: 0.25, drift: velocity, size: reach * (0.05 + 0.13 * chance() ** 2) });
    }
    flash = { at: at.clone(), velocity: velocity.clone(), born: time, life: 0.7 * slow, strength: 900 * reach * reach };
}

/** Whether the player or a patrol fired it, by which its colour tells. */
function friendly(owner: number): boolean
{
    return owner === ownId || roster[owner]?.kind === "Patrol";
}

function reachFor(id: number): number
{
    const kind = roster[id]?.kind;
    return id === ownId ? 8 : kind ? Math.min(reachOf(hulls[kind]), 260) : 8;
}

type HitEvent = Extract<TimedEvent, { type: "hit" }>;

function showHit({ id, harm, outcome, at, normal, velocity, time }: HitEvent): void
{
    if (outcome === "ground")
    {
        sparks(5, time, at, normal, still, 45, "cannonLight");
        for (let i = 0; i < 2; i++) {add("fire", time, 0.9 + 0.6 * chance(), at, "gravel", { velocity: normal.clone().multiplyScalar(6 + 8 * chance()), drag: 2, size: 1, grown: 5, strength: 0.5 });}
        return;
    }
    if (outcome === "shield")
    {
        lightShield(id, at, time);
        sparks(harm === "laser" ? 2 : 4, time, at, normal, velocity, 40, "shieldLight", 0.3);
        add("glow", time, 0.14, at, "shieldLight", { drift: velocity, size: 5, grown: 3, strength: 1.6 });
        return;
    }
    sparks(harm === "crash" ? 22 : 9, time, at, normal, velocity, 75, "fire", 0.6);
    add("glow", time, 0.12, at, "fireHot", { drift: velocity, size: 5, grown: 3, strength: 3 });
    if (chance() < 0.5) {add("fire", time, 0.9, at, "burntSmoke", { velocity: normal.clone().multiplyScalar(9), drag: 2, drift: velocity, size: 0.6, grown: 3.2, strength: 0.7 });}
}

const inverse = new Quaternion();
const shown: Pose = { position: new Vector3(), orientation: new Quaternion() };
/** The player's ship as it is drawn. */
let player: Pose = shown;

/** Where a ship is at a scene time, or null when it isn't there any more. */
function poseOf(id: number, time: number): Pose | null
{
    if (id === ownId) {return isDown() ? null : player;}
    const route = roster[id];
    if (!route || !flying(route, time)) {return null;}
    samplePose(route, time, shown.position, shown.orientation);
    return shown;
}

function lightShield(id: number | null, at: Vector3, time: number): void
{
    const pose = id === null ? null : poseOf(id, time);
    if (id === null || !pose) {return;}
    // The bubble is an ellipsoid; the way is to where the hit is on the unit ball it is stretched from.
    const touch = at.clone().sub(pose.position).applyQuaternion(inverse.copy(pose.orientation).invert()).divide(bubbleSize(id)).normalize();
    const mine = bubbles.filter(bubble => bubble.id === id);
    if (mine.length >= 3) {bubbles.splice(bubbles.indexOf(mine[0] as Bubble), 1);}
    bubbles.push({ id, born: time, touch });
}

const sizes = new Map<number, Vector3>();

/** Half the axes of the shield round a ship: a little beyond its boxes. */
function bubbleSize(id: number): Vector3
{
    const known = sizes.get(id);
    if (known) {return known;}
    const kind = roster[id]?.kind;
    const boxes = id === ownId ? ownBoxes : kind ? hulls[kind] : [];
    const reaches = [0, 1, 2].map(axis => Math.max(...boxes.map(({ middle, half }) => Math.abs(middle[axis] ?? 0) + (half[axis] ?? 0))));
    // Round enough to look like a bubble, however flat the ship is.
    const least = Math.max(...reaches) * 0.45;
    const size = new Vector3(...reaches.map(reach => Math.max(reach, least) * 1.22));
    sizes.set(id, size);
    return size;
}

function showEvent(event: TimedEvent): void
{
    const { time } = event;
    if (event.type === "hit") {showHit(event);}
    else if (event.type === "beam")
    {
        add("beam", time, 0.13, event.from, "beamLight", { velocity: event.to.clone().sub(event.from), drift: event.velocity, size: 2.6, strength: 4 });
        add("glow", time, 0.07, event.from, "beamLight", { drift: event.velocity, size: 2, grown: 1, strength: 2 });
    }
    else if (event.type === "shot") {add("glow", time, 0.06, event.at, friendly(event.owner) ? "cannonLight" : "hostileLight", { drift: event.velocity, size: 2.6, grown: 1.4, strength: 3 });}
    else if (event.type === "launch") {add("fire", time, 1, event.at, "burntSmoke", { drift: event.velocity, size: 0.6, grown: 3.5, strength: 0.6 });}
    else if (event.type === "blast") {explode(time, event.at, event.velocity, 7, 0);}
    else if (event.type === "destroyed") {explode(time, event.at, event.velocity, reachFor(event.id), 34);}
}

const here = new Vector3();
const there = new Vector3();
const going = new Vector3();

/** Where a particle is relative to the camera at an age, and how it moves relative to its drift. */
function placeParticle({ at, velocity, drag, drift }: Particle, age: number): void
{
    const run = drag > 0 ? (1 - Math.exp(-drag * age)) / drag : age;
    here.set(at.x - eye.x + velocity.x * run + drift.x * age, at.y - eye.y + velocity.y * run + drift.y * age, at.z - eye.z + velocity.z * run + drift.z * age);
    going.copy(velocity).multiplyScalar(drag > 0 ? Math.exp(-drag * age) : 1);
}

const matrix = new Matrix4();
const turned = new Quaternion();
const axis = new Vector3();
const scale = new Vector3();

/** How far a beam's bright pulse has come at an age: it crosses in this time, in seconds. */
const beamTime = 0.05;

function drawParticle(particle: Particle, age: number): void
{
    const { type, life, size, grown, strength, tint, seed, velocity } = particle;
    const share = age / life;
    if (type === "beam")
    {
        here.subVectors(particle.at, eye).addScaledVector(particle.drift, age);
        there.copy(here).add(velocity);
        const fade = (1 - share) ** 1.5;
        streakLights.put(here, there, size * 3.4, tint, 0.14 * strength * fade, 0.8, 0);
        streakLights.put(here, there, size, tint, 0.4 * strength * fade, 0.8, 0.5);
        const [head, tail] = [Math.min(1, age / beamTime), Math.max(0, Math.min(1, age / beamTime - 0.5))];
        if (tail < 1) {streakLights.put(there.copy(here).addScaledVector(velocity, head), here.addScaledVector(velocity, tail), size * 1.5, tint, strength, 0.1, 1);}
        return;
    }
    placeParticle(particle, age);
    if (type === "spark")
    {
        there.copy(here).addScaledVector(going, -0.035);
        streakLights.put(here, there, size, tint, strength * (1 - share), 0, 0.4);
        return;
    }
    if (type === "chunk")
    {
        axis.set(Math.sin(seed * 40), Math.cos(seed * 70), Math.sin(seed * 90 + 1)).normalize();
        turned.setFromAxisAngle(axis, seed * 6 + age * (1 + 5 * seed));
        // Burns up at the end rather than vanishing at once.
        const left = size * Math.min(1, (1 - share) * 5);
        chunks.put(matrix.compose(here, turned, scale.set(left * (0.6 + seed), left * 0.5, left * (1.7 - seed))), tint);
        if (share < 0.45) {puffs.put(here, size * 2.2, puffShape.glow, 0, 0.7 * (1 - share / 0.45), 0, lightOf("fire"));}
        return;
    }
    const radius = size + (grown - size) * (type === "glow" ? share : 1 - (1 - share) ** 2.4);
    if (type === "fire") {puffs.put(here, radius, puffShape.fire, Math.max(0, 1 - share * 1.9), strength * Math.min(1, age * 14) * (1 - share) ** 0.8, seed, tint);}
    else {puffs.put(here, radius, puffShape[type], 0, strength * (1 - share) ** 2, seed, tint);}
}

/** Smoke behind missiles and flares, a puff every so often while they burn. */
const trailEvery = 0.028;
let trailed = 0;

function leaveTrails(time: number): void
{
    if (time < trailed) {trailed = time;}
    if (time - trailed < trailEvery) {return;}
    trailed = time;
    for (const { position, nose, velocity } of inFlight.missiles)
    {
        add("fire", time, 1.5, position.clone().addScaledVector(nose, -2.5), "steam", { velocity: velocity.clone().multiplyScalar(0.12), drag: 2, size: 0.5, grown: 2.8, strength: 0.32 });
    }
    for (const { position, velocity } of inFlight.flares) {add("fire", time, 1.1, position, "steam", { drift: velocity.clone().multiplyScalar(0.7), size: 0.5, grown: 2.6, strength: 0.25 });}
}

const ahead = new Vector3(0, 0, -1);
/** A missile's body, across and along, in metres. */
const missileSize = new Vector3(0.38, 0.38, 3.2);

/** Draws shots, missiles and flares; the flight model is `lead` seconds ahead of the picture. */
function drawFlight(time: number, lead: number): void
{
    const back = (at: Vector3, velocity: Vector3): Vector3 => here.set(at.x - eye.x - velocity.x * lead, at.y - eye.y - velocity.y * lead, at.z - eye.z - velocity.z * lead);
    for (const { owner, position, velocity, way, age, gun } of inFlight.shots)
    {
        back(position, velocity);
        there.copy(here).addScaledVector(way, -Math.min(34, Math.max(0, age - lead) * gun.speed));
        streakLights.put(here, there, 4.4, lightOf(friendly(owner) ? "cannonLight" : "hostileLight"), 3.2, 0.05, 0.8);
    }
    for (const { position, velocity, nose, target } of inFlight.missiles)
    {
        back(position, velocity);
        turned.setFromUnitVectors(ahead, nose);
        chunks.put(matrix.compose(here, turned, missileSize), lightOf("ship"));
        here.addScaledVector(nose, -1.8);
        there.copy(here).addScaledVector(nose, -7);
        const role = target === ownId ? "hostileLight" : "fire";
        streakLights.put(here, there, 4, lightOf(role), 3, 0, 1);
        puffs.put(here, 4.5, puffShape.glow, 0, 2.4, 0, lightOf(role));
    }
    for (const { position, velocity, age } of inFlight.flares)
    {
        const flicker = (0.75 + 0.25 * Math.sin(time * 71 + position.x)) * Math.min(1, (3.5 - age) * 2);
        back(position, velocity);
        puffs.put(here, 9, puffShape.glow, 0, 2.2 * flicker, 0, lightOf("flareLight"));
        puffs.put(here, 1.6, puffShape.glow, 0, 9 * flicker, 0, lightOf("fireHot"));
    }
}

const bubbleLife = 0.75;
/** The player looks out through their own shield, so it lights up less. */
const ownGlow = 0.22;

function drawShields(time: number): void
{
    bubbles = bubbles.filter(({ born }) => time - born < bubbleLife && time >= born - 0.1);
    for (const { id, born, touch } of bubbles)
    {
        const pose = poseOf(id, time);
        if (!pose) {continue;}
        here.set(pose.position.x - eye.x, pose.position.y - eye.y, pose.position.z - eye.z);
        shields.put(matrix.compose(here, pose.orientation, bubbleSize(id)), axis.copy(touch).multiplyScalar(id === ownId ? ownGlow : 1), Math.max(0, time - born) / bubbleLife);
    }
}

let started = false;

/** Draws the fight at the picture's scene time, `lead` seconds behind the flight model, after what happened since the last frame, with the player's ship as it is drawn; call once per frame after the camera is placed. */
export function drawCombat(time: number, lead: number, happened: readonly TimedEvent[], ship: { position: WorldVec; orientation: Quaternion }): void
{
    player = { position: new Vector3().copy(ship.position), orientation: ship.orientation };
    if (!started)
    {
        started = true;
        startEffectLook();
    }
    for (const event of happened) {showEvent(event);}
    leaveTrails(time);
    for (const batch of [streakLights, puffs, shields, chunks]) {batch.begin();}
    particles = particles.filter(({ born, life }) => time < born + life && time > born - 1);
    for (const particle of particles)
    {
        const age = time - particle.born;
        if (age >= 0) {drawParticle(particle, age);}
    }
    drawFlight(time, lead);
    drawShields(time);
    for (const batch of [streakLights, puffs, shields, chunks]) {batch.end();}
    const age = Math.max(0, time - flash.born);
    const strength = age < flash.life ? flash.strength * (1 - age / flash.life) ** 2 : 0;
    here.set(flash.at.x - eye.x, flash.at.y - eye.y, flash.at.z - eye.z).addScaledVector(flash.velocity, age);
    lightUp(here, strength);
}
