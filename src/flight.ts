import { Matrix4, Quaternion, Vector3 } from "three/webgpu";

import { airShare, bankedTurn, bankTuning, smoothstep, wantedBank } from "./bank.ts";
import type { BoostMeter, Drive, Thrusters } from "./drive.ts";
import { commandThrust, driveTuning, fitThrust, makeBoost, stepBoost, thrusters, topSpeed } from "./drive.ts";
import { features } from "./features.ts";
import { horizonShare } from "./readings.ts";
import type { Planet } from "./system.ts";
import { centreDistance, chooseReference, groundHeight, home, relative } from "./system.ts";
import type { WorldVec } from "./world.ts";

// The ship's flight model: a hand-written rigid body stepped at a fixed 60 Hz. Thrust acts along
// the ship's own axes (forward is -z, up +y, right +x, as for a three.js camera) and torque about
// them. Assisted mode flies like an arcade ship: letting go of the stick stops the spin, sideways
// drift is cancelled and the throttle sets a target speed, with gravity and drag compensated, so
// zero throttle hovers. In air, left/right banks the ship and the bank turns it (src/bank.ts), the
// velocity turning with the nose; in space and at a hover it yaws flat. Near the ground it also
// rolls the wings back to the horizon when the roll is let go, cushions the sink and climbs over
// the ground ahead; below a few metres, slow and with the throttle at zero, it sinks and settles on
// the ground until throttle or lift take it off again. With flight assist off ("newtonian") the
// ship keeps its velocity until thrust changes it, while the stick still commands turn rates, flat
// and without a bank turn, so the nose can swing round while the ship drifts on. Hitting the ground
// too fast is a bump that stops the ship; what that costs it is up to combat (src/combat/combat.ts).
// With combat a fast ship meets the slope it flies into rather than level ground.
//
// The drive (src/drive.ts) sets the speed limit and the thrusters: the cruise drive's grow with the
// height above the ground, the combat drive caps the speed, boosts above the cap and thrusts harder
// ahead than any other way. Height, gravity and drag all measure from the reference body, chosen
// afresh each step. The player's ship is the one everything outside a step asks about; opponents
// (src/opponents/) fly by the same rules, each with a state of its own.

/** The simulation's fixed time step, in seconds. */
export const fixedStep = 1 / 60;

/** How the flight computer helps: flight assist on ("assisted") or off ("newtonian"). */
export type FlightMode = "assisted" | "newtonian";

/** What left/right does in assisted mode: "plane" banks to turn everywhere, "classic" only in air and yaws flat elsewhere. */
export type Steering = "plane" | "classic";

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
    /** How fast a bank turns the heading, about straight up and on top of the spin, in radians per second; positive to the right. */
    turnRate: number;
    /** The bank against the level the ship carries along in space, in radians; near a planet that level is the horizon. */
    lean: number;
}

/** The pilot's commands, each from -1 to 1. Positive is nose up, nose right, roll right, right, up and forward. */
export interface FlightInput {
    pitch: number;
    yaw: number;
    roll: number;
    strafe: number;
    lift: number;
    throttle: number;
    /** Whether the boost is held; only the combat drive boosts. */
    boost?: boolean;
    /** Whether the trigger is held; the flight model leaves it to combat. */
    fire?: boolean;
}

/** What a guidance computer asks of assisted flight for one step, in world terms: the velocity to fly, an acceleration to add on top, the attitude to turn to and how fast that attitude itself turns, in rad/s. */
export interface Steer {
    velocity: Vector3;
    acceleration: Vector3;
    forward: Vector3;
    up: Vector3;
    rate: Vector3;
}

/** The switches the pilot can flip. */
export interface FlightSettings {
    mode: FlightMode;
    /** The drive; cruise when left out. */
    drive?: Drive;
    steering: Steering;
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

/** Assisted mode's top turn rates (pitch, yaw, roll) in rad/s. */
export const maxRate: Readonly<Vector3> = new Vector3(0.9, 0.6, 1.4);
/** How fast the thrusters reach any turn rate, in rad/s². */
const maxAngularAcceleration = new Vector3(3, 2, 5);
/** How quickly the flight computer reaches a commanded turn rate and a target velocity, in seconds. */
const rateLag = 0.3;
/** How quickly guided flight turns towards a commanded attitude, in seconds: slow enough against rateLag not to overshoot. */
const attitudeLag = 1.2;
const velocityLag = 0.6;
/** Below the first height the wings level fully when the roll is let go, fading out by the second, in metres. */
const levelFull = 2000;
const levelNone = 10_000;
/** How quickly the wings come back to level, in seconds: slow enough against rateLag not to overshoot. */
const levelLag = 1.2;
/** Below this height, slow and at zero throttle, the ship sinks to the ground, in metres and m/s. */
const settleHeight = 6;
const settleSpeed = 8;
const sinkSpeed = 1.5;
/** Throttle below this share still lets the ship settle, so the lever needn't sit exactly at zero. */
const idleThrottle = 0.03;
/** Assisted mode's cushion: near the ground it sinks no faster than sinkSpeed plus this share of the height per second. */
const cushion = 0.5;
/** Moving faster than settleSpeed, assisted mode climbs to keep this clear of the ground it will reach within the look-ahead times, in metres and seconds. */
const floorHeight = 8;
const lookAhead = [0.5, 1, 1.5];
const lookFurthest = 1.5;
/** Faster than this into the ground is a bump that stops the ship; slower and it slides, in m/s. */
const bumpSpeed = 6;
/** Faster than this the slope of the ground counts, measured over this far, in m/s and metres. */
const slopeSpeed = 12;
const slopeReach = 8;
/** How quickly a landed ship turns to sit level on the ground, in seconds. */
const sitLag = 0.5;
/** Sideways and vertical target speeds in assisted mode, as a share of the speed limit. */
const slideShare = 0.25;

/** What the flight model keeps about one ship from step to step, beside its motion. */
export interface FlightState {
    /** The body height, gravity and drag measure from. */
    reference: Planet;
    landed: boolean;
    boost: BoostMeter;
    boosting: boolean;
    /** How fast the ship hit the ground in the last step, square to it, in m/s; 0 without a hit. */
    impact: number;
    /** How much left/right banked the ship in the last step rather than yawing it flat, from 0 to 1. */
    banking: number;
}

/** The state of a ship in flight that nothing has happened to yet. */
export function makeFlightState(): FlightState
{
    return { reference: home, landed: false, boost: makeBoost(), boosting: false, impact: 0, banking: 0 };
}

/** The player's ship, which everything outside a step asks about. */
const own = makeFlightState();
/** The ship being stepped. */
let state = own;

/** The boost meter: its charge from 0 to 1 and whether it is cooling down. */
export function boostMeter(): { charge: number; cooling: boolean; active: boolean }
{
    return { charge: state.boost.charge, cooling: state.boost.cooling, active: state.boosting };
}

/** The top speed for a ship's height in a drive as of the last step, boost included, in m/s. */
export function shipTopSpeed(position: WorldVec, settings: FlightSettings): number
{
    return topSpeed(heightAboveGround(position), settings.drive ?? "cruise", state.boosting);
}

/** How fast the last step ran the ship into the ground, square to its slope, in m/s; 0 when it didn't. */
export function groundImpact(): number
{
    return state.impact;
}

/** Whether the ship sits on the ground. */
export function isLanded(): boolean
{
    return state.landed;
}

/** The body height, gravity and drag measure from: the one whose surface is nearest the ship. */
export function referenceBody(): Planet
{
    return state.reference;
}

/** Chooses the reference body for a world position, keeping the current one until another is clearly nearer. */
export function settleReference(position: WorldVec): Planet
{
    state.reference = chooseReference(position, state.reference);
    return state.reference;
}

/** The height of a world position above the reference body's ground under it, in metres. */
export function heightAboveGround(position: WorldVec): number
{
    return centreDistance(state.reference, position) - state.reference.radius - groundHeight(state.reference, position);
}

/** The air's density relative to the ground's at a height, zero at the atmosphere's top. */
export function airDensity(height: number): number
{
    if (height >= atmosphereTop) {return 0;}
    const top = Math.exp(-atmosphereTop / scaleHeight);
    return (Math.exp(-Math.max(height, 0) / scaleHeight) - top) / (1 - top);
}

// Gravity from the reference body only, falling off with the inverse square of the distance to its centre.
function gravityAt(position: WorldVec, target: Vector3): Vector3
{
    const { x, y, z } = relative(state.reference, position);
    const r = Math.hypot(x, y, z);
    const pull = -state.reference.gravity * state.reference.radius * state.reference.radius / (r * r * r);
    return target.set(x * pull, y * pull, z * pull);
}

function approach(current: number, target: number, lag: number, limit: number, dt: number): number
{
    const rate = Math.max(-limit, Math.min(limit, (target - current) / lag));
    return current + rate * dt;
}

const gravity = new Vector3();
const thrust = new Vector3();
const limits: Thrusters = { forward: 0, reverse: 0, lateral: 0, vertical: 0 };
const wanted = new Vector3();
const dragGuess = new Vector3();
const turn = new Quaternion();
const gripTurn = new Quaternion();
const axis = new Vector3();
const up = new Vector3();
const right = new Vector3();
const shipUp = new Vector3();
const forward = new Vector3();
const turnAxis = new Vector3();
const slope = new Vector3();
const level = new Quaternion();
const sitting = new Quaternion();
const matrix = new Matrix4();

/** The unit vector straight up from the reference body's centre at a world position. */
function upAt(position: WorldVec, target: Vector3): Vector3
{
    const { x, y, z } = relative(state.reference, position);
    return target.set(x, y, z).normalize();
}

/** The ship's bank against the reference body's horizon in radians: positive with the right wing down, up to half a turn when upside down. */
export function bankAngle(ship: Ship): number
{
    upAt(ship.position, up);
    right.set(1, 0, 0).applyQuaternion(ship.orientation);
    shipUp.set(0, 1, 0).applyQuaternion(ship.orientation);
    return Math.atan2(-right.dot(up), shipUp.dot(up));
}

/** How much left/right banks the ship rather than yawing it flat, from 0 to 1, as of the last step. */
export function bankingShare(): number
{
    return state.banking;
}

/** The roll rate, about the ship's backward axis, that brings the wings back to level near the ground without air to bank in. */
function levelRoll(bank: number, height: number): number
{
    const strength = Math.min(1, Math.max(0, (levelNone - height) / (levelNone - levelFull)));
    return strength * bank / levelLag;
}

/** How much the ship is in a loop, upside down and still pulling: its roll is left alone until the pull or the loop ends. */
function looping(bank: number, input: FlightInput): number
{
    return Math.abs(input.pitch) * (1 - Math.abs(input.yaw)) * smoothstep(Math.PI / 2, Math.PI * 2 / 3, Math.abs(bank));
}

/** The roll rate, about the ship's backward axis, towards the bank the stick asks for; level when it is let go. */
function bankRoll(bank: number, input: FlightInput): number
{
    return (1 - looping(bank, input)) * (bank - wantedBank(input.yaw, input.pitch)) / bankTuning.bankLag;
}

function mix(from: number, to: number, share: number): number
{
    return from + (to - from) * share;
}

function turnBySpin(ship: Ship, dt: number): void
{
    const angle = ship.spin.length() * dt;
    if (angle > 0)
    {
        ship.orientation.multiply(turn.setFromAxisAngle(axis.copy(ship.spin).normalize(), angle)).normalize();
    }
}

// With flight assist off the stick still commands turn rates, flat, so the mouse's springing stick
// stops the turn as in assisted flight; only the velocity is left alone.
function steerUnassisted(ship: Ship, input: FlightInput, dt: number): void
{
    state.banking = 0;
    ship.turnRate = 0;
    ship.lean = 0;
    const { spin } = ship;
    spin.x = approach(spin.x, input.pitch * maxRate.x, rateLag, maxAngularAcceleration.x, dt);
    spin.y = approach(spin.y, -input.yaw * maxRate.y, rateLag, maxAngularAcceleration.y, dt);
    spin.z = approach(spin.z, -input.roll * maxRate.z, rateLag, maxAngularAcceleration.z, dt);
    turnBySpin(ship, dt);
}

/** An angle brought to within half a turn either way. */
function halfTurn(angle: number): number
{
    return Math.atan2(Math.sin(angle), Math.cos(angle));
}

/** What left/right steers by in one step. */
interface Footing {
    /** The bank the turn follows: against the horizon, or in space against the ship's own level. */
    bank: number;
    /** How much the horizon rather than the ship's own level is what counts as level. */
    horizon: number;
    /** How much the ship flies on its wings, or in the plane style as if it did, rather than hovers or drifts. */
    carried: number;
    air: number;
}

/** Works out what the ship steers by; leaves the unit vectors up, right and shipUp for it. */
function findFooting(ship: Ship, input: FlightInput, settings: FlightSettings, dt: number): Footing
{
    const bank = bankAngle(ship);
    forward.set(0, 0, -1).applyQuaternion(ship.orientation);
    const air = settings.air ? airShare(state.reference, ship.position) : 0;
    const flying = smoothstep(bankTuning.hoverSpeed, bankTuning.flyingSpeed, ship.velocity.dot(forward));
    // With the nose near straight up or down the horizon gives no bank to speak of.
    const upright = smoothstep(bankTuning.steepest, bankTuning.steep, Math.hypot(right.dot(up), shipUp.dot(up)));
    if (settings.steering === "classic")
    {
        ship.lean = 0;
        state.banking = air * flying * upright;
        return { bank, horizon: 1, carried: air * flying, air };
    }
    state.banking = flying;
    const horizon = horizonShare(heightAboveGround(ship.position) / state.reference.radius) * upright * (1 - looping(bank, input));
    const pull = horizon < 1 ? 1 - Math.exp(-dt * bankTuning.horizonPull * horizon / (1 - horizon)) : 1;
    ship.lean = halfTurn(ship.lean + pull * halfTurn(bank - ship.lean));
    return { bank: ship.lean, horizon, carried: flying, air };
}

// The ship's own level keeps still while the ship rolls into a bank, but comes along on a free roll
// and at a hover. On a free roll it runs ahead by as much as the roll will coast on once let go, so
// the ship stops there instead of swinging back.
function carryLevel(ship: Ship, input: FlightInput, dt: number): void
{
    ship.lean -= ship.spin.z * dt;
    const free = input.roll === 0 ? 1 - state.banking : 1;
    const wanted = state.banking * (wantedBank(input.yaw, input.pitch) + ship.spin.z * bankTuning.bankLag);
    ship.lean += free * (wanted - ship.lean) * Math.min(1, dt / bankTuning.freeRollLag);
}

/** The axis a bank turns the ship about, into turnAxis: straight up by the horizon, or the ship's own level. */
function findTurnAxis({ bank, horizon }: Footing): void
{
    const flat = Math.hypot(right.dot(up), shipUp.dot(up));
    turnAxis.copy(shipUp).multiplyScalar(Math.cos(bank)).addScaledVector(right, -Math.sin(bank));
    turnAxis.multiplyScalar(mix(1, flat, horizon)).addScaledVector(forward, horizon * forward.dot(up)).normalize();
}

function steerAssisted(ship: Ship, input: FlightInput, settings: FlightSettings, dt: number): void
{
    const footing = findFooting(ship, input, settings, dt);
    const { bank, carried, air } = footing;
    findTurnAxis(footing);

    const { spin } = ship;
    spin.x = approach(spin.x, input.pitch * maxRate.x, rateLag, maxAngularAcceleration.x, dt);
    spin.y = approach(spin.y, -input.yaw * maxRate.y * (1 - state.banking), rateLag, maxAngularAcceleration.y, dt);
    if (input.roll === 0)
    {
        const top = mix(maxRate.z, bankTuning.rollRate, state.banking);
        const rate = (1 - carried) * levelRoll(bankAngle(ship), heightAboveGround(ship.position)) + state.banking * bankRoll(bank, input);
        spin.z = approach(spin.z, Math.max(-top, Math.min(top, rate)), mix(rateLag, bankTuning.rollLag, state.banking), mix(maxAngularAcceleration.z, bankTuning.rollAcceleration, state.banking), dt);
    }
    else {spin.z = approach(spin.z, -input.roll * maxRate.z, rateLag, maxAngularAcceleration.z, dt);}

    // A free roll flies straight on, so a barrel roll doesn't weave, unless left/right is held too.
    const turning = state.banking * (input.roll === 0 ? 1 : Math.abs(input.yaw));
    // Without air the turn follows the bank the ship is rolling to, so a free roll coasts out straight.
    const ahead = settings.steering === "plane" ? (1 - air) * spin.z * bankTuning.bankLag : 0;
    ship.turnRate = approach(ship.turnRate, turning * bankedTurn(bank - ahead, ship.velocity.length(), air), bankTuning.turnLag, Infinity, dt);

    turnBySpin(ship, dt);
    if (settings.steering === "plane") {carryLevel(ship, input, dt);}
    ship.orientation.premultiply(turn.setFromAxisAngle(turnAxis, -ship.turnRate * dt)).normalize();
    // The velocity turns with the nose, so the ship doesn't skid. Only the heading: climbing and
    // sinking stay with the thrust, which keeps the ship off the ground.
    // In the combat drive outside air the velocity also follows a share of the nose's whole turn, as
    // an arcade fighter grips the space it flies through; the thrusters take out the drift left.
    const grip = settings.drive === "combat" ? driveTuning.grip * (1 - air) : 0;
    axis.set(0, 0, -1).applyQuaternion(ship.orientation);
    if (grip > 0) {ship.velocity.applyQuaternion(gripTurn.identity().slerp(turn.setFromUnitVectors(forward, axis), grip));}
    const swing = forward.cross(axis).dot(turnAxis);
    ship.velocity.applyAxisAngle(turnAxis, carried * (1 - grip) * swing);
}

const wantedSpin = new Quaternion();
const error = new Quaternion();
const inverse = new Quaternion();
const rateFeed = new Vector3();

// Turns towards the commanded attitude with assisted mode's own rate and thrust limits, adding the
// attitude's own turn so a steady circle needs no lag; no bank turn. Near a planet the bank counts
// against the horizon, as in plane-style flight, so handing back levels the wings as letting go would.
function steerGuided(ship: Ship, steer: Steer, dt: number): void
{
    state.banking = 0;
    ship.turnRate = 0;
    forward.copy(steer.forward).normalize();
    right.crossVectors(forward, steer.up);
    if (right.lengthSq() < 1e-8) {right.set(1, 0, 0).applyQuaternion(ship.orientation);}
    right.normalize();
    shipUp.crossVectors(right, forward);
    wantedSpin.setFromRotationMatrix(matrix.makeBasis(right, shipUp, forward.negate()));
    inverse.copy(ship.orientation).invert();
    error.multiplyQuaternions(inverse, wantedSpin);
    if (error.w < 0) {error.set(-error.x, -error.y, -error.z, -error.w);}
    // The error's vector part times this is its axis times its angle, over the lag.
    const half = Math.acos(Math.min(1, error.w));
    const scale = (half > 1e-9 ? 2 * half / Math.sin(half) : 2) / attitudeLag;
    rateFeed.copy(steer.rate).applyQuaternion(inverse);
    const { spin } = ship;
    const target = (axisPart: number, feed: number, top: number): number => Math.max(-top, Math.min(top, axisPart * scale + feed));
    spin.x = approach(spin.x, target(error.x, rateFeed.x, maxRate.x), rateLag, maxAngularAcceleration.x, dt);
    spin.y = approach(spin.y, target(error.y, rateFeed.y, maxRate.y), rateLag, maxAngularAcceleration.y, dt);
    spin.z = approach(spin.z, target(error.z, rateFeed.z, maxRate.z), rateLag, maxAngularAcceleration.z, dt);
    turnBySpin(ship, dt);
    ship.lean = horizonShare(heightAboveGround(ship.position) / state.reference.radius) * bankAngle(ship);
}

/** Whether the pilot leaves the throttle, lift and slide alone. */
function idleInput(input: FlightInput): boolean
{
    return Math.abs(input.throttle) < idleThrottle && input.lift === 0 && input.strafe === 0;
}

/** Whether a landed ship stays down: not posed elsewhere, still assisted and left idle (reverse throttle included). */
function staysLanded(ship: Ship, input: FlightInput, assisted: boolean): boolean
{
    return heightAboveGround(ship.position) <= settleHeight && assisted && input.throttle < idleThrottle && input.lift <= 0 && input.strafe === 0;
}

const ahead: WorldVec = { x: 0, y: 0, z: 0 };

// The upward speed that keeps the ship floorHeight above the ground it is heading for, from where it
// would be at each look-ahead time; -Infinity when slow or too high up to reach the ground that soon.
function climbNeeded(ship: Ship, height: number): number
{
    const speed = ship.velocity.length();
    if (speed < settleSpeed || height > floorHeight + speed * lookFurthest) {return -Infinity;}
    const rising = ship.velocity.dot(up);
    let needed = -Infinity;
    for (const t of lookAhead)
    {
        ahead.x = ship.position.x + ship.velocity.x * t;
        ahead.y = ship.position.y + ship.velocity.y * t;
        ahead.z = ship.position.z + ship.velocity.z * t;
        needed = Math.max(needed, rising + (floorHeight - heightAboveGround(ahead)) / t);
    }
    return needed;
}

// The thrust that brings the velocity to the target within the lag, after gravity and drag. Near the
// ground the target sinks no faster than the cushion allows, idle just above it, it sinks gently so
// the ship settles, and moving, it climbs over the ground ahead.
// A guided step flies the commanded velocity, within the speed limit, plus its acceleration instead.
// A boost asks for the top speed ahead whatever the throttle.
function assistedThrust(ship: Ship, input: FlightInput, height: number, density: number, limit: number, steer?: Steer): void
{
    if (steer) {wanted.copy(steer.velocity).clampLength(0, limit);}
    else {wanted.set(input.strafe * slideShare * limit, input.lift * slideShare * limit, state.boosting ? -limit : -input.throttle * limit).applyQuaternion(ship.orientation);}
    upAt(ship.position, up);
    const sink = -wanted.dot(up) - (sinkSpeed + cushion * Math.max(height, 0));
    if (sink > 0) {wanted.addScaledVector(up, sink);}
    if (!steer && idleInput(input) && height < settleHeight && ship.velocity.length() < settleSpeed)
    {
        wanted.addScaledVector(up, -sinkSpeed);
    }
    const climb = climbNeeded(ship, height) - wanted.dot(up);
    if (climb > 0) {wanted.addScaledVector(up, climb);}
    dragGuess.copy(ship.velocity).multiplyScalar(-dragCoefficient * density * ship.velocity.length());
    thrust.subVectors(wanted, ship.velocity).divideScalar(velocityLag).sub(gravity).sub(dragGuess);
    if (steer) {thrust.add(steer.acceleration);}
    inverse.copy(ship.orientation).invert();
    fitThrust(thrust.applyQuaternion(inverse), limits).applyQuaternion(ship.orientation);
}

// Thrust straight from the controls, a boost full ahead; at the speed limit it can still turn or
// slow the ship but not speed it up.
function newtonianThrust(ship: Ship, input: FlightInput, limit: number): void
{
    commandThrust(thrust.set(input.strafe, input.lift, state.boosting ? -1 : -input.throttle), limits).applyQuaternion(ship.orientation);
    const speed = ship.velocity.length();
    const along = speed > 0 ? thrust.dot(ship.velocity) / speed : 0;
    if (speed >= limit && along > 0) {thrust.addScaledVector(ship.velocity, -along / speed);}
}

/** Works out gravity and the thrust for a step, within the drive's limits; returns the air's density. */
function push(ship: Ship, input: FlightInput, settings: FlightSettings, guided?: Steer): number
{
    const height = heightAboveGround(ship.position);
    const density = settings.air ? state.reference.air * airDensity(height) : 0;
    if (settings.gravity) {gravityAt(ship.position, gravity);}
    else {gravity.set(0, 0, 0);}
    const drive = settings.drive ?? "cruise";
    const limit = topSpeed(height, drive, state.boosting);
    thrusters(height, drive, settings.air ? airShare(state.reference, ship.position) : 0, state.boosting, limits);
    if (settings.mode === "assisted") {assistedThrust(ship, input, height, density, limit, guided);}
    else {newtonianThrust(ship, input, limit);}
    return density;
}

/** Advances the player's ship by one fixed step; in assisted mode a steer, when given, flies instead of the input. */
export function stepShip(ship: Ship, input: FlightInput, settings: FlightSettings, dt = fixedStep, steer?: Steer): void
{
    advance(ship, input, settings, dt, steer);
}

/** Advances another ship by one fixed step by the same rules, its state being its own. */
export function stepOther(ship: Ship, other: FlightState, input: FlightInput, settings: FlightSettings, dt = fixedStep): void
{
    state = other;
    try {advance(ship, input, settings, dt);}
    finally {state = own;}
}

function advance(ship: Ship, input: FlightInput, settings: FlightSettings, dt: number, steer?: Steer): void
{
    settleReference(ship.position);
    const assisted = settings.mode === "assisted";
    const guided = assisted ? steer : undefined;
    state.impact = 0;
    state.landed &&= !guided && staysLanded(ship, input, assisted);
    state.boosting = stepBoost(state.boost, settings.drive === "combat" && input.boost === true && !guided && !state.landed, dt);
    if (state.landed)
    {
        sit(ship, input, dt);
        return;
    }
    if (guided) {steerGuided(ship, guided, dt);}
    else if (assisted) {steerAssisted(ship, input, settings, dt);}
    else {steerUnassisted(ship, input, dt);}

    const density = push(ship, input, settings, guided);
    ship.velocity.addScaledVector(thrust, dt).addScaledVector(gravity, dt);
    // Drag taken implicitly, so it stays stable however fast the ship hits the air.
    ship.velocity.divideScalar(1 + dragCoefficient * density * ship.velocity.length() * dt);
    ship.position.x += ship.velocity.x * dt;
    ship.position.y += ship.velocity.y * dt;
    ship.position.z += ship.velocity.z * dt;
    touch(ship, assisted && !guided && idleInput(input));
}

/** Lifts a ship that sank below the clearance back onto the ground, returning the unit vector up. */
function liftOut(ship: Ship): Vector3 | null
{
    const height = heightAboveGround(ship.position);
    if (height >= clearance) {return null;}
    upAt(ship.position, up);
    const lift = clearance - height;
    ship.position.x += up.x * lift;
    ship.position.y += up.y * lift;
    ship.position.z += up.z * lift;
    return up;
}

/** The unit vector square to the ground at a world position, from its height a few metres around. */
function slopeAt(position: WorldVec): Vector3
{
    const here = groundHeight(state.reference, position);
    right.set(up.y, up.z, up.x).cross(up).normalize();
    forward.crossVectors(up, right);
    slope.copy(up);
    for (const way of [right, forward])
    {
        ahead.x = position.x + way.x * slopeReach;
        ahead.y = position.y + way.y * slopeReach;
        ahead.z = position.z + way.z * slopeReach;
        slope.addScaledVector(way, (here - groundHeight(state.reference, ahead)) / slopeReach);
    }
    return slope.normalize();
}

// The ground stops the ship. Slow and idle, it settles there; hard, it bumps to a stop; otherwise it
// loses its speed into the ground and slides on.
function touch(ship: Ship, idle: boolean): void
{
    if (!liftOut(ship)) {return;}
    const normal = features.combat && ship.velocity.length() > slopeSpeed ? slopeAt(ship.position) : up;
    const into = -ship.velocity.dot(normal);
    if (into > bumpSpeed)
    {
        state.impact = into;
        ship.velocity.copy(normal).multiplyScalar(0.2 * into);
        ship.spin.set(0, 0, 0);
        ship.turnRate = 0;
        return;
    }
    if (into > 0) {ship.velocity.addScaledVector(normal, into);}
    // The gas giant's floor holds the ship up but is nothing to stand on.
    if (idle && ship.velocity.length() < settleSpeed && state.reference.terrain.kind !== "gas")
    {
        state.landed = true;
        ship.velocity.set(0, 0, 0);
    }
}

// A landed ship rests on the ground, turning to sit level with its nose on the same heading; only
// yaw steers it.
function sit(ship: Ship, input: FlightInput, dt: number): void
{
    ship.velocity.set(0, 0, 0);
    ship.spin.set(0, 0, 0);
    ship.turnRate = 0;
    ship.lean = 0;
    state.banking = 0;
    if (input.yaw !== 0)
    {
        upAt(ship.position, up);
        ship.orientation.premultiply(turn.setFromAxisAngle(up, -input.yaw * maxRate.y * dt)).normalize();
    }
    upAt(ship.position, up);
    forward.set(0, 0, -1).applyQuaternion(ship.orientation);
    forward.addScaledVector(up, -forward.dot(up));
    if (forward.lengthSq() > 1e-6)
    {
        // Rotation whose -z is the level heading and +y is up.
        right.crossVectors(forward.normalize(), up);
        level.setFromRotationMatrix(matrix.makeBasis(right, up, forward.negate()));
        sitting.copy(ship.orientation).slerp(level, 1 - Math.exp(-dt / sitLag));
        ship.orientation.copy(sitting);
    }
    if (!liftOut(ship))
    {
        // Rest exactly on the ground, even where it falls away beneath the ship.
        const height = heightAboveGround(ship.position);
        ship.position.x -= up.x * (height - clearance);
        ship.position.y -= up.y * (height - clearance);
        ship.position.z -= up.z * (height - clearance);
    }
}

/** A ship at rest at a world position, pointing along its default axes. */
export function makeShip(position: WorldVec, orientation = new Quaternion()): Ship
{
    return { position: { ...position }, velocity: new Vector3(), orientation: orientation.clone(), spin: new Vector3(), turnRate: 0, lean: 0 };
}

/** Copies one ship's state into another. */
export function copyShip(from: Ship, to: Ship): void
{
    Object.assign(to.position, from.position);
    to.velocity.copy(from.velocity);
    to.orientation.copy(from.orientation);
    to.spin.copy(from.spin);
    to.turnRate = from.turnRate;
    to.lean = from.lean;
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
    target.turnRate = current.turnRate;
    target.lean = current.lean;
}
