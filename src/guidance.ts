import { Matrix4, Quaternion, Vector3 } from "three/webgpu";

import { smoothstep } from "./bank.ts";
import { features } from "./features.ts";
import type { Ship, Steer } from "./flight.ts";
import { fixedStep, heightAboveGround, referenceBody } from "./flight.ts";
import type { Route, RouteMotion, TrafficKind } from "./routes.ts";
import { makeMotion, sampleMotion, trafficSpans } from "./routes.ts";
import { speedLimit } from "./speed.ts";
import { wanderOffset } from "./wander.ts";
import type { WorldVec } from "./world.ts";

// Station keeping on a traffic route, for assisted flight. The station is an offset in the route's
// own frame (x right, y up, z back): trailing behind and a little below, or alongside in echelon. Each step
// asks for the station's velocity plus a closing velocity, slewed at an approach acceleration so
// the ship eases in, and adds the station's acceleration on top, so a circle or an orbit needs
// no error to hold. To look flown rather than railed, the station wanders slowly round its place
// (see wander.ts), the ship banks and yaws into each correction, the approach curves in from one
// side, the last stretch settles like a damped spring with a small overshoot, and the station's
// acceleration is felt a moment late, so the ship lags into a turn and catches up out of it. A
// straight line to the station that would pass through the contact is replaced by stepping aside
// first. The ship's own flight model keeps its thrust and turn limits, the speed limit and the
// ground protection. Nothing here moves the contact or the ship. With the livelyFollow feature
// off, the station holds still and the ship keeps it exactly.

/** Where the ship keeps station: trailing behind, or alongside. */
export type Station = "trail" | "alongside";

/** Distances round a contact, in metres, all from its size. */
export interface Spacing {
    /** How far behind the trailing station is: room for the contact's exhaust, the ship and its chase camera. */
    trail: number;
    /** How far below the contact the trailing station is, so the contact shows about six degrees over the chase camera's axis, clear of the ship's own silhouette. */
    drop: number;
    /** How far to the side and behind the alongside station starts: in echelon, so the contact stays in view from the chase camera and the cockpit. */
    side: number;
    behind: number;
    /** The least distance the ship may come to the contact's centre. */
    clear: number;
    /** The furthest an adjusted alongside station may move out, each way. */
    reach: number;
}

/** The spacing round a kind of contact. */
export function spacing(kind: TrafficKind): Spacing
{
    const span = trafficSpans[kind];
    const side = 0.9 * span + 30;
    const trail = 2 * span + 40;
    return { trail, drop: 0.1 * (trail + 16) + 4, side, behind: 1.3 * side, clear: 0.75 * span + 20, reach: 4 * span + 120 };
}

/** One engagement's state. */
export interface Guide {
    route: Route;
    station: Station;
    /** The station in the route's frame: x right, y up, z back. */
    offset: Vector3;
    /** The commanded velocity relative to the station, slewed towards the closing velocity. */
    relative: Vector3;
    /** The approach acceleration, in m/s², set at the start from the distance and speed to make up. */
    approach: number;
    /** How long the station has been faster than the ship may fly, and how long the ship has been far off without closing in, for giving up. */
    slow: number;
    stuck: number;
    /** The distance to the station and whether the ship holds it, as of the last step. */
    error: number;
    settled: boolean;
    /** The distance to the station's place before its wander, as of the last step. */
    nominal: number;
    /** The station's acceleration as the pilot feels it, a moment late; null until the first step. */
    felt: Vector3 | null;
    /** Which way the approach curves in: 1 or -1, from the route. */
    curve: number;
    /** Whether it flies like a pilot (livelyFollow, as when it started) or holds the station exactly. */
    lively: boolean;
}

/** Seconds to close the last stretch: well over four rate lags of assisted flight (0.6 s), so only the spring below overshoots. */
const closeTime = 3;
/** About how long an approach from rest should take, in seconds. */
const approachTime = 20;
const leastApproach = 5;
/** The station may move no faster than this share of the speed limit before the ship gives up. */
const fastShare = 0.97;
const slowTime = 2;
/** Far from the station, giving up after this long closing slower than the distance over closeLimit, in seconds. */
const stuckTime = 25;
const closeLimit = 120;
/** The bank the guidance asks for in a turn is at most this, in radians. */
const steepestBank = Math.PI / 3;
/** The station stays this high above the ground, in metres. */
const floor = 40;
/** How far apart in time the frame is sampled to find how it turns, in seconds. */
const frameStep = 0.05;
const standardGravity = 9.81;
/** How far ahead a pass too close to the contact is foreseen, in seconds. */
const dodgeAhead = 5;
/** How late the station's acceleration is felt, in seconds: the lag into a turn. */
const turnLag = 1.1;
/** Inside this share of the trailing distance the last stretch is a damped spring. */
const springReach = 0.6;
/** How late the velocity follows on the last stretch, in seconds: with closeTime, a damped spring. */
const springLag = 0.75;
/** The most the felt acceleration may trail the station's, in m/s², so a hard turnaround stays a slight lag. */
const feltGap = 3;
/** How far aside the approach aims, as a share of the distance, fading out within a few trailing distances. */
const curveShare = 0.12;
/** Bank and heading into a correction: how much more than the turn alone the bank shows, the most sideways acceleration it adds in m/s² (about 17°), the relative speed that yaws the nose one radian, and the most it yaws. */
const correctionBank = 1.5;
const steepestCorrection = 3;
const headingSpeed = 90;
const steepestHeading = 0.2;

const motion = makeMotion();
const before = makeMotion();
const after = makeMotion();
const station = new Vector3();
const stationVelocity = new Vector3();
const stationAcceleration = new Vector3();
const local = new Vector3();
const aim = new Vector3();
const toAim = new Vector3();
const closing = new Vector3();
const offsetBefore = new Vector3();
const offsetAfter = new Vector3();
const offsetNow = new Vector3();
const lift = new Vector3();
const frameMatrix = new Matrix4();
const frameBefore = new Quaternion();
const back = new Vector3();
const frameAfter = new Quaternion();
const wander = new Vector3();
const wanderBefore = new Vector3();
const wanderAfter = new Vector3();
const wanderAcceleration = new Vector3();
const placed = new Vector3();
const sideways = new Vector3();

/** An offset in a route's frame turned into world axes. */
function toWorld(m: RouteMotion, offset: Vector3, target: Vector3): Vector3
{
    return target.copy(m.right).multiplyScalar(offset.x).addScaledVector(m.up, offset.y).addScaledVector(m.forward, -offset.z);
}

/** A world offset from the contact in the route's frame. */
function toLocal(m: RouteMotion, offset: Vector3, target: Vector3): Vector3
{
    return target.set(offset.dot(m.right), offset.dot(m.up), -offset.dot(m.forward));
}

/** The world offset of the ship from a point, at full precision. */
function from(ship: Ship, point: Vector3, target: Vector3): Vector3
{
    return target.set(ship.position.x - point.x, ship.position.y - point.y, ship.position.z - point.z);
}

function frameOf(m: RouteMotion, target: Quaternion): Quaternion
{
    return target.setFromRotationMatrix(frameMatrix.makeBasis(m.right, m.up, back.copy(m.forward).negate()));
}

/** The station's offset for a station kind, before any adjustment. */
export function stationOffset(kind: TrafficKind, place: Station, side: number, target = new Vector3()): Vector3
{
    const s = spacing(kind);
    return place === "trail" ? target.set(0, -s.drop, s.trail) : target.set(Math.sign(side || 1) * s.side, 0, s.behind);
}

/** Moves an alongside station by the pilot's slide and lift for one step, keeping it clear of the contact and within reach; crossing sides goes over or under. */
export function adjustOffset(guide: Guide, strafe: number, lift: number, dt = fixedStep): void
{
    const s = spacing(guide.route.kind);
    const { offset } = guide;
    offset.x = Math.max(-s.reach, Math.min(s.reach, offset.x + strafe * 0.5 * s.side * dt));
    offset.y = Math.max(-s.reach, Math.min(s.reach, offset.y + lift * 0.5 * s.side * dt));
    const keep = s.clear * 1.5;
    const flat = offset.x * offset.x + offset.z * offset.z;
    if (flat + offset.y * offset.y < keep * keep) {offset.y = (offset.y < 0 ? -1 : 1) * Math.sqrt(keep * keep - flat);}
}

/** The local up at a world position, from the reference body. */
function upAt(position: WorldVec, target: Vector3): Vector3
{
    const body = referenceBody();
    return target.set(position.x - body.position.x, position.y - body.position.y, position.z - body.position.z).normalize();
}

/** Starts guiding to a station on a route; returns a reason instead when the station is too fast to hold. */
export function startGuide(route: Route, place: Station, ship: Ship, time: number): Guide | string
{
    sampleMotion(route, time, motion);
    const offset = stationOffset(route.kind, place, toLocal(motion, from(ship, motion.position, local), local).x);
    toWorld(motion, offset, station).add(motion.position);
    const limit = speedLimit(heightAboveGround(station));
    if (motion.velocity.length() > fastShare * limit) {return "TOO FAST";}
    const distance = from(ship, station, local).length();
    const speedGap = ship.velocity.distanceTo(motion.velocity);
    const approach = Math.max(leastApproach, 4 * distance / approachTime ** 2, 2 * speedGap / approachTime);
    return {
        route, station: place, offset, relative: new Vector3().subVectors(ship.velocity, motion.velocity), approach,
        slow: 0, stuck: 0, error: distance, settled: false, nominal: distance, felt: null, curve: route.id % 2 === 0 ? 1 : -1,
        lively: features.livelyFollow,
    };
}

/** Switches between trailing and alongside, on the side the ship is on. */
export function setStation(guide: Guide, place: Station, ship: Ship, time: number): void
{
    sampleMotion(guide.route, time, motion);
    guide.station = place;
    stationOffset(guide.route.kind, place, toLocal(motion, from(ship, motion.position, local), local).x, guide.offset);
}

// Far out, aims a little aside of the station (rightwards or leftwards by the route, else up),
// so the ship curves in rather than coming straight down the line.
function curveIn(guide: Guide, ship: Ship, trail: number, m: RouteMotion, aimAt: Vector3): Vector3
{
    closing.set(aimAt.x - ship.position.x, aimAt.y - ship.position.y, aimAt.z - ship.position.z);
    const distance = closing.length();
    const bend = curveShare * distance * smoothstep(trail, 4 * trail, distance);
    if (bend <= 0 || !guide.lively) {return aimAt;}
    closing.divideScalar(distance);
    sideways.copy(m.right).addScaledVector(closing, -m.right.dot(closing));
    if (sideways.lengthSq() < 1e-4) {sideways.copy(m.up).addScaledVector(closing, -m.up.dot(closing));}
    return aimAt.addScaledVector(sideways.normalize(), guide.curve * bend);
}

// Where to head for: the station, or when the straight way there passes too close to the contact,
// a point off to the side the ship is on, level with it while it is too close to the contact's
// line, then level with the station.
function chooseAim(guide: Guide, ship: Ship, m: RouteMotion, target: Vector3): Vector3
{
    const s = spacing(guide.route.kind);
    toLocal(m, from(ship, m.position, local), local);
    const offset = placed;
    // The closest the segment from the ship to the station comes to the contact.
    toAim.subVectors(offset, local);
    const along = toAim.lengthSq() > 0 ? Math.max(0, Math.min(1, -local.dot(toAim) / toAim.lengthSq())) : 0;
    const nearest = closing.copy(local).addScaledVector(toAim, along).length();
    if (nearest >= s.clear) {return curveIn(guide, ship, s.trail, m, toWorld(m, offset, target).add(m.position));}
    const aside = Math.hypot(local.x, local.y);
    const step = s.clear * 1.8;
    const [sx, sy] = aside > 1 ? [local.x / aside, local.y / aside] : [0, 1];
    closing.set(sx * step, sy * step, aside < s.clear * 1.5 ? local.z : offset.z);
    return toWorld(m, closing, target).add(m.position);
}

const drift = new Vector3();
const miss = new Vector3();

// When the contact is about to pass closer than the clearance, whoever is overtaking whom, the
// velocity gets a push sideways, straight away rather than slewed.
function dodge(ship: Ship, m: RouteMotion, clear: number, velocity: Vector3): void
{
    from(ship, m.position, miss);
    drift.subVectors(velocity, m.velocity);
    const speed = drift.lengthSq();
    if (speed < 1e-6) {return;}
    const when = Math.max(0, Math.min(dodgeAhead, -miss.dot(drift) / speed));
    if (when === 0) {return;}
    miss.addScaledVector(drift, when);
    const short = clear * 1.2 - miss.length();
    if (short <= 0) {return;}
    if (miss.lengthSq() < 1e-6) {miss.copy(m.up);}
    velocity.addScaledVector(miss.normalize(), short / Math.max(when, 0.5));
}

// The station's place, velocity and acceleration at a scene time, lifted clear of the ground into
// `lift`; also leaves the route's motion and the motions a frame step either side.
function placeStation(g: Guide, time: number): void
{
    sampleMotion(g.route, time, motion);
    sampleMotion(g.route, time - frameStep, before);
    sampleMotion(g.route, time + frameStep, after);
    const alongside = g.station === "alongside";
    wanderOffset(g.route, alongside, time, wander).multiplyScalar(g.lively ? 1 : 0);
    wanderOffset(g.route, alongside, time - frameStep, wanderBefore).multiplyScalar(g.lively ? 1 : 0);
    wanderOffset(g.route, alongside, time + frameStep, wanderAfter).multiplyScalar(g.lively ? 1 : 0);
    toWorld(motion, wanderAcceleration.copy(wanderAfter).add(wanderBefore).addScaledVector(wander, -2).divideScalar(frameStep * frameStep), wanderAcceleration);
    toWorld(motion, placed.copy(g.offset).add(wander), offsetNow);
    toWorld(before, wanderBefore.add(g.offset), offsetBefore);
    toWorld(after, wanderAfter.add(g.offset), offsetAfter);
    station.copy(motion.position).add(offsetNow);
    stationVelocity.subVectors(offsetAfter, offsetBefore).divideScalar(2 * frameStep).add(motion.velocity);
    stationAcceleration.copy(offsetAfter).add(offsetBefore).addScaledVector(offsetNow, -2).divideScalar(frameStep * frameStep).add(motion.acceleration);
    const low = floor - heightAboveGround(station);
    upAt(station, lift).multiplyScalar(Math.max(low, 0));
    station.add(lift);
    // An alongside station the pilot moved too low stays where the ground let it.
    if (low > 0 && g.station === "alongside") {g.offset.y += low;}
}

// Slews the commanded relative velocity towards closing on the aim point at the approach
// acceleration, braking in time; pushed straight out if the ship is ever inside the clearance.
function slewRelative(g: Guide, ship: Ship, clear: number, dt: number): void
{
    chooseAim(g, ship, motion, aim).add(lift);
    toAim.set(aim.x - ship.position.x, aim.y - ship.position.y, aim.z - ship.position.z);
    const distance = toAim.length();
    // A hard-turning contact needs a quicker correction than the approach allowed for.
    const approach = Math.max(g.approach, 0.1 * stationAcceleration.length());
    const apart = from(ship, motion.position, local).length();
    const speed = Math.min(distance / closeTime, Math.sqrt(2 * 0.8 * approach * distance));
    closing.copy(toAim).multiplyScalar(distance > 1e-6 ? speed / distance : 0);
    if (apart < clear) {closing.addScaledVector(local, 2 * (clear - apart) / Math.max(apart, 1));}
    const change = toAim.subVectors(closing, g.relative);
    // On the last stretch the velocity follows a moment late rather than at a steady rate, which
    // with the closing speed makes a damped spring: it settles with a small overshoot.
    if (g.lively && distance < springReach * spacing(g.route.kind).trail) {change.multiplyScalar(Math.min(1, dt / springLag));}
    const most = approach * dt;
    if (change.length() > most) {change.setLength(most);}
    g.relative.add(change);
}

// Faces the way the ship goes while far off and the contact's way once near, nosed a little into
// the sideways and vertical drift relative to it; banks into the turn as felt, more so into a
// correction; and feeds the frame's own turn forward once near.
function aimAttitude(g: Guide, steer: Steer, ship: Ship, near: number): void
{
    if (steer.velocity.length() > 1) {steer.forward.copy(steer.velocity).normalize();}
    else {steer.forward.set(0, 0, -1).applyQuaternion(ship.orientation);}
    steer.forward.multiplyScalar(1 - near).addScaledVector(motion.forward, near);
    if (steer.forward.lengthSq() < 1e-6) {steer.forward.copy(motion.forward);}
    steer.forward.normalize();
    sideways.subVectors(steer.velocity, motion.velocity);
    const share = g.lively ? near : 0;
    const heading = (along: Vector3): number => share * Math.max(-steepestHeading, Math.min(steepestHeading, sideways.dot(along) / headingSpeed));
    steer.forward.addScaledVector(motion.right, heading(motion.right)).addScaledVector(motion.up, heading(motion.up)).normalize();
    const steepest = standardGravity * Math.tan(steepestBank);
    const correction = correctionBank * (wanderAcceleration.dot(motion.right) + g.relative.dot(motion.right) / closeTime);
    const turning = (g.felt ?? stationAcceleration).dot(motion.right) + share * Math.max(-steepestCorrection, Math.min(steepestCorrection, correction));
    const bank = Math.max(-steepest, Math.min(steepest, turning));
    steer.up.copy(motion.up).multiplyScalar(standardGravity).addScaledVector(motion.right, bank).normalize();

    frameOf(before, frameBefore);
    frameOf(after, frameAfter);
    frameAfter.multiply(frameBefore.invert());
    if (frameAfter.w < 0) {frameAfter.set(-frameAfter.x, -frameAfter.y, -frameAfter.z, -frameAfter.w);}
    const half = Math.acos(Math.min(1, frameAfter.w));
    const scale = (half > 1e-9 ? 2 * half / Math.sin(half) : 2) / (2 * frameStep);
    steer.rate.set(frameAfter.x, frameAfter.y, frameAfter.z).multiplyScalar(scale * near);
}

/** One step's command towards the station, from the ship's state at a scene time; a reason instead when it must give up. */
export function guide(g: Guide, ship: Ship, time: number, steer: Steer, dt = fixedStep): Steer | string
{
    const s = spacing(g.route.kind);
    placeStation(g, time);
    // Measured where the station is, so a ship coming up from below isn't turned away for being low.
    g.slow = stationVelocity.length() > fastShare * speedLimit(heightAboveGround(station)) ? g.slow + dt : 0;
    const limit = speedLimit(heightAboveGround(ship.position));
    if (g.slow > slowTime) {return "TOO FAST";}

    const felt = g.felt ??= stationAcceleration.clone();
    felt.lerp(stationAcceleration, g.lively ? Math.min(1, dt / turnLag) : 1);
    felt.sub(stationAcceleration).clampLength(0, feltGap).add(stationAcceleration);
    const last = g.error;
    g.error = from(ship, station, local).length();
    g.nominal = from(ship, toWorld(motion, wander, closing).negate().add(station), local).length();
    g.settled = g.error < Math.max(0.1 * s.trail, 10) && ship.velocity.distanceTo(stationVelocity) < Math.max(0.05 * stationVelocity.length(), 5);
    g.stuck = g.error > 3 * s.trail && (last - g.error) / dt < Math.max(1, g.error / closeLimit) ? g.stuck + dt : 0;
    if (g.stuck > stuckTime) {return "CAN'T CLOSE";}

    slewRelative(g, ship, s.clear, dt);
    steer.velocity.copy(stationVelocity).add(g.relative);
    dodge(ship, motion, s.clear, steer.velocity);
    // A step adds the acceleration to the ship's velocity before moving it, so aiming half a step
    // back makes it move as far as the station does over the step.
    steer.velocity.addScaledVector(felt, -dt / 2).clampLength(0, limit);
    steer.acceleration.copy(felt);
    aimAttitude(g, steer, ship, 1 - smoothstep(2 * s.trail, 8 * s.trail, g.error));
    return steer;
}

/** An empty steer to fill. */
export function makeSteer(): Steer
{
    return { velocity: new Vector3(), acceleration: new Vector3(), forward: new Vector3(), up: new Vector3(), rate: new Vector3() };
}
