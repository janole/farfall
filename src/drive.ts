import { speedLimit, thrustAcceleration } from "./speed.ts";

// The ship's two drives in normal space, the `combatDrive` feature. The cruise drive is the travel
// drive: its speed limit and thrust grow with the height above the ground (src/speed.ts), so it
// crosses between planets in minutes. The combat drive caps the speed at a few hundred m/s so fights
// stay close and readable, with a boost above the cap that drains a meter and, once emptied, cools
// down until full again. Its thrusters are per axis, the main engines stronger than the reverse and
// manoeuvring thrusters; in thick air they fade into the cruise drive's even thrust, so flying on
// the wings is the same in either drive. With flight assist on the velocity grips a share of every
// turn of the nose (src/flight.ts), so turns stay tight with a little drift for the thrusters. Near
// the ground the height's limit stays below the cap. Nothing here touches three.js.

/** Which drive flies the ship. */
export type Drive = "cruise" | "combat";

/** Every tuning value of the combat drive in one place. */
export const driveTuning = {
    /** The combat speed cap and the boost's, in m/s. */
    cap: 300,
    boostCap: 550,
    /** Thruster accelerations in m/s²: the main engines, reverse, sideways and up/down. */
    main: 100,
    reverse: 60,
    lateral: 50,
    vertical: 50,
    /** The share of the nose's turn the velocity follows outside air with flight assist on: the arcade grip. */
    grip: 0.8,
    /** How much harder the main engines push while boosting. */
    boostThrust: 1.8,
    /** How long a full meter boosts, how long it takes to refill and how long after a boost it starts to, in seconds. */
    boostTime: 4,
    rechargeTime: 6,
    rechargeDelay: 1,
};

/** The thrusters' top accelerations along the ship's axes, in m/s². */
export interface Thrusters {
    forward: number;
    reverse: number;
    lateral: number;
    vertical: number;
}

/** A vector along the ship's own axes: +x right, +y up, -z forward. */
export interface Local {
    x: number;
    y: number;
    z: number;
}

/** The boost meter: its charge from 0 to 1, whether it is cooling down after running empty, and the time since the last boost. */
export interface BoostMeter {
    charge: number;
    cooling: boolean;
    rest: number;
}

/** A full boost meter. */
export function makeBoost(): BoostMeter
{
    return { charge: 1, cooling: false, rest: Infinity };
}

/** Advances the meter by a step and returns whether the ship boosts in it: while asked for, with charge left and not cooling down. */
export function stepBoost(meter: BoostMeter, wanted: boolean, dt: number): boolean
{
    const boosting = wanted && !meter.cooling && meter.charge > 0;
    if (boosting)
    {
        meter.rest = 0;
        meter.charge = Math.max(0, meter.charge - dt / driveTuning.boostTime);
        meter.cooling = meter.charge === 0;
        return true;
    }
    meter.rest += dt;
    if (meter.rest >= driveTuning.rechargeDelay) {meter.charge = Math.min(1, meter.charge + dt / driveTuning.rechargeTime);}
    if (meter.charge === 1) {meter.cooling = false;}
    return false;
}

/** The top speed at a height above the ground in a drive, in m/s; boosting lifts the combat cap. */
export function topSpeed(height: number, drive: Drive, boosting = false): number
{
    const limit = speedLimit(height);
    if (drive === "cruise") {return limit;}
    return Math.min(limit, boosting ? driveTuning.boostCap : driveTuning.cap);
}

/** The thrusters at a height in a drive, with the share of thick air from 0 to 1, into target. */
export function thrusters(height: number, drive: Drive, air: number, boosting: boolean, target: Thrusters): Thrusters
{
    const even = thrustAcceleration(height);
    if (drive === "cruise")
    {
        target.forward = target.reverse = target.lateral = target.vertical = even;
        return target;
    }
    const t = driveTuning;
    target.forward = (t.main + (even - t.main) * air) * (boosting ? t.boostThrust : 1);
    target.reverse = t.reverse + (even - t.reverse) * air;
    target.lateral = t.lateral + (even - t.lateral) * air;
    target.vertical = t.vertical + (even - t.vertical) * air;
    return target;
}

/** The limit along one local axis for a component's sign. */
function axisLimit(axis: "x" | "y" | "z", value: number, limits: Thrusters): number
{
    if (axis === "x") {return limits.lateral;}
    if (axis === "y") {return limits.vertical;}
    return value <= 0 ? limits.forward : limits.reverse;
}

/** Shortens a wanted local acceleration, keeping its direction, until the thrusters can give it: within an ellipsoid of their limits, a sphere when they are even. */
export function fitThrust<T extends Local>(wanted: T, limits: Thrusters): T
{
    const share = Math.hypot(wanted.x / axisLimit("x", wanted.x, limits), wanted.y / axisLimit("y", wanted.y, limits), wanted.z / axisLimit("z", wanted.z, limits));
    if (share > 1)
    {
        wanted.x /= share;
        wanted.y /= share;
        wanted.z /= share;
    }
    return wanted;
}

/** The local acceleration from commands from -1 to 1 along each axis (+x right, +y up, -z forward), taken together no more than full. */
export function commandThrust<T extends Local>(command: T, limits: Thrusters): T
{
    const length = Math.hypot(command.x, command.y, command.z);
    const scale = length > 1 ? 1 / length : 1;
    command.x *= scale * axisLimit("x", command.x, limits);
    command.y *= scale * axisLimit("y", command.y, limits);
    command.z *= scale * axisLimit("z", command.z, limits);
    return command;
}
