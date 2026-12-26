import type { Quaternion } from "three/webgpu";
import { Vector3 } from "three/webgpu";

import type { Gun } from "../combat/guns.ts";
import { missileTuning } from "../combat/missiles.ts";
import { driveTuning } from "../drive.ts";
import type { FlightInput, Ship } from "../flight.ts";
import { maxRate } from "../flight.ts";
import { leadTime } from "../lead.ts";
import { random } from "../terrain.ts";

// One pilot's head: from what is around a ship to the stick, the trigger and the flares, once a
// step. The ship flies by the player's flight model, so a pilot can do nothing the player can't: it
// closes in, makes an attack run at the lead point, breaks off before it runs into its target,
// weaves when it is shot at and runs for it when its hull is low. A pilot's skill is how steadily it
// aims, how long it fires, how hard it flies and how soon it drops flares. All its choices come from
// a seed. No drawing, so it runs in Node.

/** How good a pilot is. */
export type Skill = "rookie" | "seasoned" | "ace";

/** What a skill comes to. */
interface Profile {
    /** How far the aim wanders off, in radians. */
    wander: number;
    /** How much of its target's turning it aims ahead of, from 0 to 1. */
    foresight: number;
    /** Seconds it fires for and rests between bursts. */
    burst: number;
    rest: number;
    /** The share of the ship's turn rates and top speed it uses. */
    stick: number;
    throttle: number;
    /** Seconds between its missiles; Infinity for none. */
    missiles: number;
    /** How long it takes to notice a missile and drop flares, in seconds. */
    flares: number;
    /** The hull it flees at. */
    flee: number;
    /** Seconds it keeps turning after a target it can't get its nose on before it breaks off. */
    patience: number;
    /** Seconds it stays on a target's tail before it lets go, which gives whoever it is after a chance. */
    run: number;
}

/** The three skills. */
export const profiles: Readonly<Record<Skill, Profile>> = {
    rookie: { wander: 0.012, foresight: 0.4, burst: 1.2, rest: 1.2, stick: 0.8, throttle: 0.85, missiles: Infinity, flares: 3, flee: 0.35, patience: 5, run: 5 },
    seasoned: { wander: 0.008, foresight: 0.7, burst: 1.2, rest: 1.1, stick: 0.9, throttle: 0.92, missiles: 25, flares: 1.6, flee: 0.25, patience: 4, run: 6 },
    ace: { wander: 0.006, foresight: 0.9, burst: 1.5, rest: 0.7, stick: 1, throttle: 1, missiles: 16, flares: 0.8, flee: 0.15, patience: 3, run: 9 },
};

/** What a pilot is doing. */
export type Mode = "patrol" | "close" | "attack" | "extend" | "evade" | "flank" | "flee";

/** Another ship as a pilot sees it. */
export interface Seen {
    id: number;
    position: Vector3;
    velocity: Vector3;
    orientation: Quaternion;
    /** The radius of its hull, in metres. */
    reach: number;
    /** Whether it is on the pilot's side, against it or neither. */
    stance: "friend" | "foe" | "other";
}

/** What a pilot goes by in a step. */
export interface Sight {
    /** Everything near, without the ship itself. */
    others: readonly Seen[];
    /** The foe to fight; none on patrol. */
    target: Seen | null;
    /** Whether it may attack or has to wait beside the fight for its turn. */
    turn: boolean;
    hull: number;
    /** Whether the ship was hit in the last moments. */
    hit: boolean;
    /** Whether a missile is after it. */
    hunted: boolean;
    gun: Gun;
    /** The ship's own reach, and how much of the flight model's turn rates it has. */
    reach: number;
    agility: number;
    /** Straight up and the height above the ground, or null far from any. */
    ground: { up: Vector3; height: number } | null;
    /** The place it circles on patrol. */
    post: Vector3;
}

/** What a pilot asks for in a step. */
export interface Orders {
    input: FlightInput;
    /** Where to shoot, as a unit vector, or null to hold fire. */
    shoot: Vector3 | null;
    missile: boolean;
    flares: boolean;
}

/** A pilot and what it remembers. */
export interface Pilot {
    skill: Skill;
    mode: Mode;
    /** Seconds in the mode, and how long it means to stay when that is settled beforehand. */
    since: number;
    until: number;
    clock: number;
    /** The way it goes when it breaks off or weaves. */
    way: Vector3;
    /** Seconds until it weaves another way; until it may weave again, drops flares and launches a missile. */
    weave: number;
    /** Seconds its target has kept out of its sight. */
    blind: number;
    /** Seconds it has had its target before its guns. */
    run: number;
    calm: number;
    alarm: number;
    missile: number;
    /** Its target's velocity a step ago, and how that has been changing lately. */
    last: Vector3;
    turning: Vector3;
    /** Where in its wander and its bursts it is, different for every pilot. */
    phase: number;
    dice: () => number;
    orders: Orders;
}

/** A pilot on patrol. */
export function makePilot(skill: Skill, seed: number): Pilot
{
    const dice = random(seed);
    const input: FlightInput = { pitch: 0, yaw: 0, roll: 0, strafe: 0, lift: 0, throttle: 0, boost: false };
    return {
        skill, mode: "patrol", since: 0, until: 0, clock: 0, way: new Vector3(), last: new Vector3(), turning: new Vector3(), weave: 0, blind: 0, run: 0, calm: 0,
        alarm: profiles[skill].flares, missile: profiles[skill].missiles * (0.3 + 0.4 * dice()), phase: dice() * 100, dice,
        orders: { input, shoot: null, missile: false, flares: false },
    };
}

/** The numbers of how fights are flown, in metres, seconds and radians. */
export const pilotTuning = {
    /** It closes in at full speed beyond this, and attacks from here. */
    attackFrom: 1500,
    /** Shots are fired within this range. */
    fireWithin: 1300,
    /** How far off the nose the guns still reach the lead point, in radians. */
    swivel: 0.05,
    /** It breaks off this near, and earlier by this many seconds of closing speed. */
    breakNear: 130,
    breakAhead: 0.6,
    /** How far from its target it waits for its turn. */
    flank: 1700,
    /** How near the ground it goes, and how many seconds of sinking it looks ahead. */
    floor: 300,
    sinkAhead: 4,
    /** How wide its circle on patrol is, and the share of the top speed it flies there. */
    patrol: 900,
    patrolThrottle: 0.3,
    /** How sharply it turns towards where it wants to go, per second. */
    gain: 1.9,
    /** It turns away from what it would run into within this time, by this much room. */
    avoidAhead: 2.2,
    room: 22,
};

const nose = new Vector3();
const offset = new Vector3();
const motion = new Vector3();
const aim = new Vector3();
const wanted = new Vector3();
const across = new Vector3();
const miss = new Vector3();
const swing = new Vector3();
const shot = new Vector3();
const axis = new Vector3();

function enter(pilot: Pilot, mode: Mode, until = Infinity): void
{
    pilot.mode = mode;
    pilot.since = 0;
    pilot.until = until;
}

/** A way square to another, thrown with the pilot's dice. */
function sideways(pilot: Pilot, along: Vector3, target: Vector3): Vector3
{
    do {target.set(pilot.dice() - 0.5, pilot.dice() - 0.5, pilot.dice() - 0.5).projectOnPlane(along);}
    while (target.lengthSq() < 0.01);
    return target.normalize();
}

/** Turns the ship's nose towards `wanted`, which itself swings at `swing` in rad/s: rolls until the turn is a pull or, a slight one, a push, since the ship pitches faster than it yaws. */
function steer(ship: Ship, input: FlightInput, stick: number, inAir: boolean): void
{
    const inverse = ship.orientation.clone().invert();
    const { x, y, z } = axis.copy(wanted).applyQuaternion(inverse);
    const rate = across.copy(swing).applyQuaternion(inverse);
    const { gain } = pilotTuning;
    const clamp = (value: number): number => Math.max(-stick, Math.min(stick, value));
    const angle = Math.atan2(Math.hypot(x, y), -z);
    const sine = Math.max(Math.hypot(x, y), 1e-6);
    // The turn rates it takes: up and to the right.
    const rise = y / sine * angle * gain + rate.x;
    const right = x / sine * angle * gain - rate.y;
    const turn = Math.hypot(rise, right);
    let over = Math.atan2(right, rise);
    if (turn < 0.5 && Math.abs(over) > Math.PI / 2) {over -= Math.sign(over) * Math.PI;}
    // In air a yaw banks the ship instead of turning it, so there it rolls for the least turn.
    input.roll = clamp(over * 2.5 / maxRate.z * Math.min(1, turn / (inAir ? 0.05 : 0.35)));
    input.pitch = clamp(rise / maxRate.x);
    input.yaw = inAir ? 0 : clamp(right / maxRate.y);
}

/** Bends the way it wants to go off whatever it would run into, and off the ground; returns whether it had to. */
function keepClear(ship: Ship, sight: Sight): boolean
{
    let danger = 0;
    for (const other of sight.others)
    {
        offset.subVectors(other.position, ship.position);
        motion.subVectors(other.velocity, ship.velocity);
        const speed = motion.lengthSq();
        const time = speed > 1 ? Math.max(0, Math.min(pilotTuning.avoidAhead, -offset.dot(motion) / speed)) : 0;
        miss.copy(offset).addScaledVector(motion, time);
        const room = sight.reach + other.reach + pilotTuning.room;
        const gap = miss.length();
        if (gap > room) {continue;}
        const urgency = (1 - gap / room) * 1.2 + 0.4;
        if (urgency <= danger) {continue;}
        danger = urgency;
        // Straight at it, any way out does, but always the same one from step to step.
        if (gap < 1) {miss.set(0, -1, 0).applyQuaternion(ship.orientation);}
        across.copy(miss).normalize().negate();
    }
    if (danger > 0) {wanted.addScaledVector(across, danger).normalize();}
    if (sight.ground)
    {
        const { up, height } = sight.ground;
        const low = pilotTuning.floor + Math.max(0, -ship.velocity.dot(up)) * pilotTuning.sinkAhead;
        const need = Math.min(1, Math.max(0, (low - height) / low * 3));
        const climb = wanted.dot(up);
        if (need > 0 && climb < need)
        {
            wanted.addScaledVector(up, need - climb).normalize();
            return true;
        }
    }
    return danger > 0;
}

/** Whether a friend is in the way of a shot. */
function friendAhead(ship: Ship, sight: Sight, way: Vector3, distance: number): boolean
{
    return sight.others.some(({ stance, position, reach }) =>
    {
        if (stance === "foe") {return false;}
        offset.subVectors(position, ship.position);
        const along = offset.dot(way);
        return along > 0 && along < distance && offset.addScaledVector(way, -along).length() < reach + 12;
    });
}

/** Picks what to do next. */
function choose(pilot: Pilot, sight: Sight, distance: number, closing: number, threatened: boolean): void
{
    const { target } = sight;
    if (!target)
    {
        if (pilot.mode !== "patrol" && pilot.mode !== "flee") {enter(pilot, "patrol");}
        return;
    }
    const profile = profiles[pilot.skill];
    if (pilot.mode === "flee") {return;}
    if (sight.hull <= profile.flee)
    {
        enter(pilot, "flee");
        return;
    }
    if (pilot.mode === "extend" || pilot.mode === "evade")
    {
        if (pilot.since < pilot.until) {return;}
        if (pilot.mode === "evade") {pilot.calm = 3 + 3 * pilot.dice();}
        enter(pilot, "close");
    }
    if ((sight.hunted && pilot.alarm <= 0.5) || (sight.hit && threatened && pilot.calm <= 0))
    {
        enter(pilot, "evade", 2 + 2 * pilot.dice());
        pilot.weave = 0;
        return;
    }
    if (!sight.turn)
    {
        if (pilot.mode !== "flank") {enter(pilot, "flank");}
        return;
    }
    if (pilot.mode !== "close" && pilot.mode !== "attack") {enter(pilot, "close");}
    if (pilot.mode === "close" && distance < pilotTuning.attackFrom) {enter(pilot, "attack");}
    if (pilot.mode !== "attack") {return;}
    const { breakNear, breakAhead } = pilotTuning;
    if (distance < breakNear + target.reach + Math.max(0, closing) * breakAhead || pilot.blind > profile.patience || pilot.run > profile.run)
    {
        // Past the target and off to one side, to come round again.
        sideways(pilot, nose, pilot.way).multiplyScalar(0.7 + 0.5 * pilot.dice()).add(nose).normalize();
        pilot.blind = 0;
        pilot.run = 0;
        enter(pilot, "extend", 1.4 + 1.2 * pilot.dice());
    }
    else if (distance > pilotTuning.attackFrom * 1.3) {enter(pilot, "close");}
}

/** Where a shot meets the target at `offset` moving at `motion`, into `aim`, with some of its turning; false if none does. */
function lead(pilot: Pilot, speed: number): boolean
{
    const time = leadTime(offset, motion, speed, aim);
    if (time === null) {return false;}
    aim.addScaledVector(pilot.turning, 0.5 * time * time * profiles[pilot.skill].foresight);
    return true;
}

/** Keeps an eye on how the target turns. */
function watch(pilot: Pilot, { velocity }: Seen, dt: number): void
{
    across.subVectors(velocity, pilot.last).divideScalar(dt);
    pilot.last.copy(velocity);
    // Not a turn but another target, or one knocked about.
    if (across.length() < 1000) {pilot.turning.lerp(across, Math.min(1, dt / 0.15));}
}

/** Works out where to go in a mode, into `wanted`, `swing` and the throttle. */
function head(pilot: Pilot, ship: Ship, sight: Sight, distance: number, closing: number): void
{
    const { input } = pilot.orders;
    const { throttle } = profiles[pilot.skill];
    swing.set(0, 0, 0);
    input.throttle = throttle;
    input.boost = false;
    const { target } = sight;
    if (!target)
    {
        // Round its post, a little ahead of where it is on the circle.
        offset.subVectors(ship.position, sight.post);
        if (offset.lengthSq() < 1) {offset.set(1, 0, 0);}
        across.set(0, 1, 0).cross(offset).normalize();
        wanted.copy(offset).setLength(pilotTuning.patrol).addScaledVector(across, pilotTuning.patrol * 0.5).setY(0).add(sight.post).sub(ship.position).normalize();
        input.throttle = pilotTuning.patrolThrottle;
        return;
    }
    offset.subVectors(target.position, ship.position);
    motion.subVectors(target.velocity, ship.velocity);
    if (pilot.mode === "flee")
    {
        wanted.copy(offset).negate().normalize();
        input.throttle = Math.min(throttle, 0.85);
        input.boost = pilot.since < 3;
        return;
    }
    if (pilot.mode === "extend")
    {
        wanted.copy(pilot.way);
        input.boost = pilot.skill !== "rookie" && distance < 500;
        return;
    }
    if (pilot.mode === "evade")
    {
        if (pilot.weave <= 0)
        {
            sideways(pilot, offset.normalize(), pilot.way).addScaledVector(nose, 0.5).normalize();
            pilot.weave = 1 + 0.8 * pilot.dice();
        }
        wanted.copy(pilot.way);
        input.boost = pilot.skill === "ace" || (pilot.skill === "seasoned" && sight.hunted);
        return;
    }
    if (pilot.mode === "flank")
    {
        // On a wide circle round the target, which moves on with it.
        across.crossVectors(offset, axis.set(0, pilot.phase > 50 ? 1 : -1, 0)).normalize();
        wanted.copy(offset).multiplyScalar((distance - pilotTuning.flank) / (distance * 600)).addScaledVector(across, 1).addScaledVector(target.velocity, 1 / driveTuning.cap).normalize();
        return;
    }
    if (pilot.mode === "close")
    {
        wanted.copy(offset).addScaledVector(motion, Math.min(3, distance / 600)).normalize();
        input.boost = distance > 2600 && wanted.dot(nose) > 0.9;
        return;
    }
    if (!lead(pilot, sight.gun.speed)) {aim.copy(offset);}
    wanted.copy(aim).normalize();
    swing.crossVectors(offset, motion).divideScalar(distance * distance);
    // Behind its target it settles at its speed instead of overtaking it.
    const speed = target.velocity.dot(nose) + (distance - 280) * 0.35;
    input.boost = distance > 1100 && closing < 60 && wanted.dot(nose) > 0.95;
    if (closing > 0) {input.throttle = Math.max(0.45, Math.min(throttle, speed / driveTuning.cap));}
}

/** One step of a pilot's thinking: what it does with the ship now. The returned orders are the pilot's own and change with the next step. */
export function think(pilot: Pilot, ship: Ship, sight: Sight, inAir: boolean, dt: number): Orders
{
    const { orders } = pilot;
    const profile = profiles[pilot.skill];
    pilot.clock += dt;
    pilot.since += dt;
    pilot.weave -= dt;
    pilot.calm -= dt;
    pilot.missile -= dt;
    orders.shoot = null;
    orders.missile = false;
    orders.flares = false;
    pilot.alarm = sight.hunted ? pilot.alarm - dt : profile.flares;
    if (pilot.alarm <= 0)
    {
        orders.flares = true;
        pilot.alarm = 2;
    }

    nose.set(0, 0, -1).applyQuaternion(ship.orientation);
    const { target } = sight;
    let distance = Infinity;
    let closing = 0;
    let threatened = false;
    if (target)
    {
        watch(pilot, target, dt);
        offset.subVectors(target.position, ship.position);
        distance = Math.max(1, offset.length());
        closing = -motion.subVectors(target.velocity, ship.velocity).dot(offset) / distance;
        threatened = across.set(0, 0, 1).applyQuaternion(target.orientation).angleTo(offset) < 0.35;
    }
    const facing = target ? offset.angleTo(nose) : 0;
    pilot.blind = facing > 0.5 ? pilot.blind + dt : 0;
    if (facing < 0.35 && distance < 900) {pilot.run += dt;}
    choose(pilot, sight, distance, closing, threatened);
    head(pilot, ship, sight, distance, closing);
    const dodging = keepClear(ship, sight);
    steer(ship, orders.input, profile.stick * sight.agility, inAir);
    if (!target || dodging || pilot.mode === "flee" || pilot.mode === "patrol") {return orders;}

    if (pilot.missile <= 0 && facing < missileTuning.seekerCone && distance > 700 && distance < missileTuning.range * 0.7 && pilot.mode !== "evade")
    {
        orders.missile = true;
        pilot.missile = profile.missiles * (0.8 + 0.4 * pilot.dice());
    }
    if (pilot.mode === "attack" && distance < pilotTuning.fireWithin) {shoot(pilot, ship, sight, target, distance);}
    return orders;
}

/** Fires in bursts while the nose is on the lead point, which it misses by its slow wander. */
function shoot(pilot: Pilot, ship: Ship, sight: Sight, target: Seen, distance: number): void
{
    const { wander, burst, rest } = profiles[pilot.skill];
    if ((pilot.clock + pilot.phase) % (burst + rest) > burst) {return;}
    motion.subVectors(target.velocity, ship.velocity);
    offset.subVectors(target.position, ship.position);
    if (!lead(pilot, sight.gun.speed)) {return;}
    if (nose.angleTo(aim) > pilotTuning.swivel + target.reach / aim.length() || friendAhead(ship, sight, shot.copy(aim).normalize(), distance)) {return;}
    const t = pilot.clock + pilot.phase;
    across.set(1, 0, 0).applyQuaternion(ship.orientation);
    shot.addScaledVector(across, wander * (Math.sin(t * 2.1) + 0.6 * Math.sin(t * 5.3)) * 0.8);
    across.set(0, 1, 0).applyQuaternion(ship.orientation);
    pilot.orders.shoot = shot.addScaledVector(across, wander * (Math.sin(t * 1.7 + 2) + 0.6 * Math.sin(t * 4.7)) * 0.8).normalize();
}
