import { Quaternion, Vector3 } from "three/webgpu";

import type { Planet } from "./system.ts";
import { centreDistance, chooseReference, groundHeight, home, relative } from "./system.ts";
import type { WorldVec } from "./world.ts";

// The ship's flight model: a hand-written rigid body stepped at a fixed 60 Hz. Thrust acts along
// the ship's own axes (forward is -z, up +y, right +x, as for a three.js camera) and torque about
// them. Assisted mode flies like an arcade ship: letting go of the stick stops the spin, sideways
// drift is cancelled and the throttle sets a target speed, with gravity and drag compensated.
// Newtonian mode keeps velocity and spin until thrust cancels them.
//
// One speed limit grows with the height above the ground, so the same controls can cross 2,000 km
// of space in minutes and still creep along the ground; the thrust scales with it. Height,
// gravity and drag all measure from the reference body, chosen afresh each step.

/** The simulation's fixed time step, in seconds. */
export const fixedStep = 1 / 60;

/** How the flight computer helps. */
export type FlightMode = "assisted" | "newtonian";

/** The ship's rigid-body state. */
export interface Ship {
    /** World position, in metres. */
    position: WorldVec;
    /** World velocity, in metres per second. */
    velocity: Vector3;
    /** Rotation from the ship's axes to the world frame. */
    orientation: Quaternion;
    /** Angular velocity about the ship's own axes, in radians per second. */
    spin: Vector3;
}

/** The pilot's commands, each from -1 to 1. Positive is nose up, nose right, roll right, right, up and forward. */
export interface FlightInput {
    pitch: number;
    yaw: number;
    roll: number;
    strafe: number;
    lift: number;
    throttle: number;
}

/** The switches the pilot can flip. */
export interface FlightSettings {
    mode: FlightMode;
    gravity: boolean;
    air: boolean;
}

/** The atmosphere's top above the ground, in metres; above it there is no drag. */
export const atmosphereTop = 60_000;
/** How far up the air thins by a factor of e, in metres. */
export const scaleHeight = 8000;
const dragCoefficient = 1.5e-4;
/** How far the ship's centre stays above the ground when it rests on it. */
const clearance = 2;

/** Top turn rates (pitch, yaw, roll) in rad/s, and how fast the thrusters reach them. */
const maxRate = new Vector3(1.2, 0.8, 2);
const maxAngularAcceleration = new Vector3(3, 2, 5);
/** How quickly the flight computer reaches a commanded turn rate and a target velocity, in seconds. */
const rateLag = 0.15;
const velocityLag = 0.6;
/** Sideways and vertical target speeds in assisted mode, as a share of the speed limit. */
const slideShare = 0.25;

/** The top speed at a height above the ground: 250 m/s at the ground, growing to about 60 km/s 2,000 km up. */
export function speedLimit(height: number): number
{
    return 250 + 0.03 * Math.max(height, 0);
}

/** The ship's thrust as an acceleration at a height: enough to reach the speed limit in about two seconds. */
function thrustAcceleration(height: number): number
{
    return Math.max(40, 0.5 * speedLimit(height));
}

let reference: Planet = home;

/** The body height, gravity and drag measure from: the one whose surface is nearest the ship. */
export function referenceBody(): Planet
{
    return reference;
}

/** Chooses the reference body for a world position, keeping the current one until another is clearly nearer. */
export function settleReference(position: WorldVec): Planet
{
    reference = chooseReference(position, reference);
    return reference;
}

/** The height of a world position above the reference body's ground under it, in metres. */
export function heightAboveGround(position: WorldVec): number
{
    return centreDistance(reference, position) - reference.radius - groundHeight(reference, position);
}

/** The air's density relative to the ground's at a height, zero at the atmosphere's top. */
function airDensity(height: number): number
{
    if (height >= atmosphereTop) {return 0;}
    const top = Math.exp(-atmosphereTop / scaleHeight);
    return (Math.exp(-Math.max(height, 0) / scaleHeight) - top) / (1 - top);
}

// Gravity from the reference body only, falling off with the inverse square of the distance to its centre.
function gravityAt(position: WorldVec, target: Vector3): Vector3
{
    const { x, y, z } = relative(reference, position);
    const r = Math.hypot(x, y, z);
    const pull = -reference.gravity * reference.radius * reference.radius / (r * r * r);
    return target.set(x * pull, y * pull, z * pull);
}

function approach(current: number, target: number, lag: number, limit: number, dt: number): number
{
    const rate = Math.max(-limit, Math.min(limit, (target - current) / lag));
    return current + rate * dt;
}

const gravity = new Vector3();
const thrust = new Vector3();
const wanted = new Vector3();
const dragGuess = new Vector3();
const turn = new Quaternion();
const axis = new Vector3();
const up = new Vector3();

function steer(ship: Ship, input: FlightInput, mode: FlightMode, dt: number): void
{
    const command = [input.pitch, -input.yaw, -input.roll];
    command.forEach((stick, i) =>
    {
        const spin = ship.spin.getComponent(i);
        const limit = maxAngularAcceleration.getComponent(i);
        const next = mode === "assisted"
            ? approach(spin, stick * maxRate.getComponent(i), rateLag, limit, dt)
            : spin + stick * limit * dt;
        ship.spin.setComponent(i, next);
    });
    const angle = ship.spin.length() * dt;
    if (angle > 0)
    {
        ship.orientation.multiply(turn.setFromAxisAngle(axis.copy(ship.spin).normalize(), angle)).normalize();
    }
}

/** Advances the ship by one fixed step. */
export function stepShip(ship: Ship, input: FlightInput, settings: FlightSettings, dt = fixedStep): void
{
    steer(ship, input, settings.mode, dt);
    settleReference(ship.position);

    const height = heightAboveGround(ship.position);
    const limit = speedLimit(height);
    const thrustLimit = thrustAcceleration(height);
    const density = settings.air ? reference.air * airDensity(height) : 0;
    if (settings.gravity) {gravityAt(ship.position, gravity);}
    else {gravity.set(0, 0, 0);}

    if (settings.mode === "assisted")
    {
        // The thrust that brings the velocity to the target within the lag, after gravity and drag.
        wanted.set(input.strafe * slideShare * limit, input.lift * slideShare * limit, -input.throttle * limit).applyQuaternion(ship.orientation);
        dragGuess.copy(ship.velocity).multiplyScalar(-dragCoefficient * density * ship.velocity.length());
        thrust.subVectors(wanted, ship.velocity).divideScalar(velocityLag).sub(gravity).sub(dragGuess).clampLength(0, thrustLimit);
    }
    else
    {
        thrust.set(input.strafe, input.lift, -input.throttle).clampLength(0, 1).multiplyScalar(thrustLimit).applyQuaternion(ship.orientation);
        // At the speed limit, thrust can still turn or slow the ship but not speed it up.
        const speed = ship.velocity.length();
        const along = speed > 0 ? thrust.dot(ship.velocity) / speed : 0;
        if (speed >= limit && along > 0) {thrust.addScaledVector(ship.velocity, -along / speed);}
    }

    ship.velocity.addScaledVector(thrust, dt).addScaledVector(gravity, dt);
    // Drag taken implicitly, so it stays stable however fast the ship hits the air.
    ship.velocity.divideScalar(1 + dragCoefficient * density * ship.velocity.length() * dt);
    ship.position.x += ship.velocity.x * dt;
    ship.position.y += ship.velocity.y * dt;
    ship.position.z += ship.velocity.z * dt;
    land(ship);
}

// The ground stops the ship: it is lifted back onto the ground and loses its speed into it.
function land(ship: Ship): void
{
    const height = heightAboveGround(ship.position);
    if (height >= clearance) {return;}
    const { x, y, z } = relative(reference, ship.position);
    const r = Math.hypot(x, y, z);
    up.set(x / r, y / r, z / r);
    const lift = clearance - height;
    ship.position.x += up.x * lift;
    ship.position.y += up.y * lift;
    ship.position.z += up.z * lift;
    const into = ship.velocity.dot(up);
    if (into < 0) {ship.velocity.addScaledVector(up, -into);}
}

/** A ship at rest at a world position, pointing along its default axes. */
export function makeShip(position: WorldVec, orientation = new Quaternion()): Ship
{
    return { position: { ...position }, velocity: new Vector3(), orientation: orientation.clone(), spin: new Vector3() };
}

/** Copies one ship's state into another. */
export function copyShip(from: Ship, to: Ship): void
{
    Object.assign(to.position, from.position);
    to.velocity.copy(from.velocity);
    to.orientation.copy(from.orientation);
    to.spin.copy(from.spin);
}

/** The pose between two steps, alpha from 0 (previous) to 1 (current), written into target. */
export function interpolate(previous: Ship, current: Ship, alpha: number, target: Ship): void
{
    const p = previous.position;
    const c = current.position;
    target.position.x = p.x + (c.x - p.x) * alpha;
    target.position.y = p.y + (c.y - p.y) * alpha;
    target.position.z = p.z + (c.z - p.z) * alpha;
    target.velocity.lerpVectors(previous.velocity, current.velocity, alpha);
    target.orientation.slerpQuaternions(previous.orientation, current.orientation, alpha);
    target.spin.copy(current.spin);
}
