import { Vector3 } from "three/webgpu";

import type { Ship } from "../flight.ts";
import { heightAboveGround, referenceBody } from "../flight.ts";
import { leadTime } from "../lead.ts";
import { relative } from "../system.ts";
import { droneRoute, flying, standDown, standUp } from "../traffic-roster.ts";
import type { Battle, Body } from "./battle.ts";
import type { Gun } from "./guns.ts";
import { missileTuning } from "./missiles.ts";

// The practice drone: something to shoot at until there are opponents. It circles ahead of the ship
// and minds its own business until it is hit, then shoots back, badly aimed bolts in bursts and now
// and then a missile, enough to try out shields and flares on. It flies a route like any contact, so
// lock, scanner and lead need nothing new. No drawing, so it runs in Node.

/** Every number of the drone in one place, in metres, seconds and radians. */
export const droneTuning = {
    /** How far ahead the middle of its circle is, how large that is and how fast it flies. */
    ahead: 1300,
    radius: 400,
    speed: 90,
    /** It keeps this far above the ground. */
    clear: 250,
    range: 1600,
    /** Bolts in a burst, the time between them and between bursts, and how far they stray. */
    burst: 5,
    every: 0.14,
    pause: 2.5,
    stray: 0.012,
    missileEvery: 14,
    missileNear: 600,
};

/** The drone's gun: the cannon's kind of shot, weaker. */
export const droneGun: Gun = { harm: "cannon", points: 6, far: 1, full: 1600, range: 2200, speed: 900, every: 0.14, heat: 0 };

/** Seconds since the drone was provoked, or null while it is left in peace. */
let angry: number | null = null;
let fired = 0;
let launched = 0;

const up = new Vector3();
const ahead = new Vector3();
const middle = new Vector3();
const offset = new Vector3();
const motion = new Vector3();
const aim = new Vector3();

/** Whether the drone is out. */
export function droneOut(time: number): boolean
{
    return flying(droneRoute, time);
}

/** Sends the drone out ahead of a ship at a scene time; it circles level with the ship, or near the ground with the horizon. */
export function sendDrone(ship: Ship, time: number): void
{
    ahead.set(0, 0, -1).applyQuaternion(ship.orientation);
    const { x, y, z } = ship.position;
    const height = heightAboveGround(ship.position);
    if (height < 20_000)
    {
        up.copy(relative(referenceBody(), ship.position)).normalize();
        ahead.projectOnPlane(up);
        if (ahead.lengthSq() < 1e-6) {ahead.set(1, 0, 0).projectOnPlane(up);}
        ahead.normalize();
    }
    else {up.set(0, 1, 0).applyQuaternion(ship.orientation);}
    middle.set(x, y, z).addScaledVector(ahead, droneTuning.ahead);
    const { centre, a, b } = droneRoute;
    // Turning so that `b × a` is up, which is how a drone's route tells its up.
    a.crossVectors(ahead, up).multiplyScalar(droneTuning.radius);
    b.copy(ahead).multiplyScalar(-droneTuning.radius);
    if (height < 20_000)
    {
        const around = [0, 1, 2, 3, 4, 5].map(i => heightAboveGround(aim.copy(middle).addScaledVector(a, Math.cos(i * Math.PI / 3)).addScaledVector(b, Math.sin(i * Math.PI / 3))));
        middle.addScaledVector(up, Math.max(0, droneTuning.clear - Math.min(...around)));
    }
    centre.copy(middle);
    droneRoute.rate = droneTuning.speed / droneTuning.radius;
    // Starts on the near side, crossing the nose.
    droneRoute.phase = Math.PI / 2 - droneRoute.rate * time;
    standUp(droneRoute);
    calmDrone();
}

/** Takes the drone away. */
export function recallDrone(): void
{
    standDown(droneRoute, Infinity);
    calmDrone();
}

/** Makes the drone shoot back. */
export function provokeDrone(): void
{
    angry ??= 0;
}

/** Lets the drone forget it was hit. */
export function calmDrone(): void
{
    angry = null;
    fired = 0;
    launched = 0;
}

/** One step of the provoked drone's fire at the player, where a shot would meet them but for how far it strays. */
export function stepDrone(drone: Body, player: Body, battle: Battle, bodies: readonly Body[], dt: number): void
{
    if (angry === null || player.health.hull <= 0) {return;}
    angry += dt;
    const { burst, every, pause, range, stray, missileEvery, missileNear } = droneTuning;
    const cycle = burst * every + pause;
    offset.subVectors(player.now.position, drone.now.position);
    const distance = offset.length();
    if (angry > (launched + 0.5) * missileEvery)
    {
        launched++;
        if (distance > missileNear && distance < missileTuning.range) {battle.launch(drone.id, player.id, drone.now.position, aim.copy(offset).normalize(), drone.velocity);}
    }
    const due = Math.floor(angry / cycle) * burst + Math.min(burst, Math.floor((angry % cycle) / every));
    if (due <= fired) {return;}
    fired = due;
    if (distance > range || leadTime(offset, motion.subVectors(player.velocity, drone.velocity), droneGun.speed, aim) === null) {return;}
    aim.normalize();
    // Strays in a spiral, the same every time.
    ahead.set(Math.sin(fired * 2.4), Math.cos(fired * 2.4), Math.sin(fired * 1.7)).multiplyScalar(stray);
    battle.fire(drone.id, droneGun, drone.now.position, aim.add(ahead).normalize(), drone.velocity, bodies);
}
