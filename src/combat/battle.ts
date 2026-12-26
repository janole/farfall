import type { Quaternion } from "three/webgpu";
import { Vector3 } from "three/webgpu";

import type { Harm, Health, Outcome, Strength } from "./damage.ts";
import { crashDamage, strike } from "./damage.ts";
import type { Gun } from "./guns.ts";
import { pointsAt } from "./guns.ts";
import type { Box, Pose } from "./hulls.ts";
import { sweep } from "./hulls.ts";
import type { Flare, Missile } from "./missiles.ts";
import { flareTuning, flyMissile, fooled, missileTuning } from "./missiles.ts";

// Everything in flight between ships, stepped with the flight model: shots, missiles and flares, what
// they hit, and ships running into each other. It knows ships only as bodies with a pose, boxes and a
// condition, so the player, traffic and opponents are all the same to it, whoever fires. What happens
// comes out as events, for the effects and the game to act on. No drawing, so it runs in Node.

/** Anything that can be hit. Positions are in the world, in metres. */
export interface Body {
    id: number;
    boxes: readonly Box[];
    /** The radius that holds all the boxes. */
    reach: number;
    strength: Strength;
    health: Health;
    /** Nothing harms it. */
    safe?: boolean;
    /** Its poses at the start and the end of the step. */
    before: Pose;
    now: Pose;
    velocity: Vector3;
}

/** A cannon shot under way. */
export interface Shot {
    owner: number;
    gun: Gun;
    position: Vector3;
    velocity: Vector3;
    /** The way it flies as whoever fired it sees it. */
    way: Vector3;
    /** Seconds since it was fired. */
    age: number;
    /** Where it was last known to be above the ground. */
    clear: Vector3;
}

/** Something that happened, where, and how fast the place moves. */
export type BattleEvent =
    | { type: "hit"; id: number | null; by: number; harm: Harm; outcome: Outcome | "ground"; points: number; at: Vector3; normal: Vector3; velocity: Vector3 }
    | { type: "beam"; owner: number; from: Vector3; to: Vector3; velocity: Vector3 }
    | { type: "shot"; owner: number; at: Vector3; way: Vector3; velocity: Vector3 }
    | { type: "launch"; owner: number; at: Vector3; velocity: Vector3 }
    | { type: "flares"; owner: number; at: Vector3 }
    | { type: "blast"; at: Vector3; velocity: Vector3 }
    | { type: "destroyed"; id: number; by: number | null; at: Vector3; velocity: Vector3 };

/** Finds where a straight way first meets the ground, or null; left out far from any. */
export type GroundTest = (from: Vector3, to: Vector3) => Vector3 | null;

/** Everything in flight and what can be done with it. */
export interface Battle {
    shots: readonly Shot[];
    missiles: readonly Missile[];
    flares: readonly Flare[];
    /** Moves everything on by a step and works out the hits; `bodies` are where they are at its start and end. */
    step: (dt: number, bodies: readonly Body[], ground?: GroundTest) => void;
    /** Fires a gun from a place along a unit vector: a beam hits at once, a shot flies. */
    fire: (owner: number, gun: Gun, at: Vector3, way: Vector3, velocity: Vector3, bodies: readonly Body[], ground?: GroundTest) => void;
    launch: (owner: number, target: number, at: Vector3, nose: Vector3, velocity: Vector3) => void;
    /** Throws out a charge of flares behind and below a ship. */
    dropFlares: (owner: number, { position, orientation }: Pose, velocity: Vector3) => void;
    /** Takes a hit off a body, as the ground does; `by` is whose it was. */
    hurt: (body: Body, by: number | null, harm: Harm, points: number, at: Vector3, normal: Vector3) => void;
    /** Lets a moving ship run into the others: pushes it out and bounces it off, and hurts both. Returns whether it touched any. */
    ram: (body: Body, bodies: readonly Body[]) => boolean;
    /** Takes what happened since the last call. */
    events: () => BattleEvent[];
    /** Removes everything in flight. */
    clear: () => void;
}

/** A shot meets the ground only this often, in steps, which is plenty for how far it flies meanwhile. */
const groundEvery = 4;
/** The player's ship as a ball when it runs into others, in metres. */
const ramRadius = 3;
/** How much of the speed into another ship comes back as a bounce. */
const bounce = 0.3;

const next = new Vector3();
const closing = new Vector3();

interface Hit {
    body: Body;
    at: number;
    normal: Vector3;
}

function firstHit(bodies: readonly Body[], owner: number, from: Vector3, to: Vector3, radius: number, still = false): Hit | null
{
    let first: Hit | null = null;
    for (const body of bodies)
    {
        if (body.id === owner || body.health.hull <= 0) {continue;}
        const touch = sweep(body.boxes, body.reach, still ? body.now : body.before, body.now, from, to, radius);
        if (touch && (!first || touch.at < first.at)) {first = { body, ...touch };}
    }
    return first;
}

/** Which way each flare of a charge leaves, along the ship's axes. */
function flareWay(i: number, turned: Quaternion): Vector3
{
    const side = i - (flareTuning.burst - 1) / 2;
    return new Vector3(side * 0.9, -0.5 - 0.2 * Math.abs(side), 1).normalize().applyQuaternion(turned);
}

/** A battle with nothing in flight. */
export function createBattle(): Battle
{
    const shots: Shot[] = [];
    const missiles: Missile[] = [];
    const flares: Flare[] = [];
    let happened: BattleEvent[] = [];
    let steps = 0;

    function hurt(body: Body, by: number | null, harm: Harm, points: number, at: Vector3, normal: Vector3): void
    {
        if (body.health.hull <= 0 || points <= 0) {return;}
        const outcome = body.safe ? "shield" : strike(body.health, body.strength, harm, points);
        happened.push({ type: "hit", id: body.id, by: by ?? body.id, harm, outcome, points, at, normal, velocity: body.velocity.clone() });
        if (outcome === "destroyed") {happened.push({ type: "destroyed", id: body.id, by, at: body.now.position.clone(), velocity: body.velocity.clone() });}
    }

    function hitGround(by: number, harm: Harm, at: Vector3, way: Vector3): void
    {
        const normal = way.clone().normalize().negate();
        happened.push({ type: "hit", id: null, by, harm, outcome: "ground", points: 0, at, normal, velocity: new Vector3() });
    }

    /** Moves a shot; false once it is spent. */
    function moveShot(shot: Shot, i: number, dt: number, bodies: readonly Body[], ground?: GroundTest): boolean
    {
        next.copy(shot.position).addScaledVector(shot.velocity, dt);
        const hit = firstHit(bodies, shot.owner, shot.position, next, 0.4);
        if (hit)
        {
            const at = shot.position.clone().lerp(next, hit.at);
            hurt(hit.body, shot.owner, shot.gun.harm, pointsAt(shot.gun, shot.age * shot.gun.speed), at, hit.normal);
            return false;
        }
        shot.position.copy(next);
        shot.age += dt;
        const spent = shot.age * shot.gun.speed > shot.gun.range;
        if (ground && (spent || (steps + i) % groundEvery === 0))
        {
            const at = ground(shot.clear, shot.position);
            if (at)
            {
                hitGround(shot.owner, shot.gun.harm, at, shot.velocity);
                return false;
            }
            shot.clear.copy(shot.position);
        }
        return !spent;
    }

    function burst(missile: Missile, at: Vector3, velocity: Vector3): void
    {
        happened.push({ type: "blast", at, velocity: velocity.clone().multiplyScalar(0.3).addScaledVector(missile.velocity, 0.1) });
    }

    /** Flies a missile; false once it has gone off. */
    function moveMissile(missile: Missile, i: number, dt: number, bodies: readonly Body[], ground?: GroundTest): boolean
    {
        const target = bodies.find(({ id, health }) => id === missile.target && health.hull > 0);
        const mark = target && { position: target.now.position, velocity: target.velocity };
        if (missile.lure && !flares.includes(missile.lure))
        {
            missile.lure = null;
            missile.lost = true;
        }
        if (mark) {missile.lure ??= flares.find(flare => fooled(missile, flare, mark)) ?? null;}
        const from = missile.position.clone();
        flyMissile(missile, missile.lure ?? mark ?? null, dt);
        const to = missile.position;
        const hit = firstHit(bodies, missile.owner, from, to, missileTuning.radius);
        if (hit)
        {
            const at = from.lerp(to, hit.at);
            burst(missile, at, hit.body.velocity);
            hurt(hit.body, missile.owner, "missile", missileTuning.points, at, hit.normal);
            return false;
        }
        if (missile.lure && to.distanceTo(missile.lure.position) < Math.max(flareTuning.radius, from.distanceTo(to)))
        {
            burst(missile, to.clone(), missile.lure.velocity);
            return false;
        }
        const landed = ground && (steps + i) % groundEvery === 0 ? ground(from, to) : null;
        if (landed) {hitGround(missile.owner, "missile", landed, missile.velocity);}
        if (landed ?? missile.age > missileTuning.life)
        {
            burst(missile, landed ?? to.clone(), landed ? new Vector3() : missile.velocity);
            return false;
        }
        return true;
    }

    function keep<Item>(list: Item[], still: (item: Item, i: number) => boolean): void
    {
        list.splice(0, Infinity, ...list.filter(still));
    }

    return {
        shots,
        missiles,
        flares,
        step: (dt, bodies, ground) =>
        {
            steps++;
            keep(flares, flare =>
            {
                flare.age += dt;
                flare.position.addScaledVector(flare.velocity, dt);
                return flare.age < flareTuning.life;
            });
            keep(shots, (shot, i) => moveShot(shot, i, dt, bodies, ground));
            keep(missiles, (missile, i) => moveMissile(missile, i, dt, bodies, ground));
        },
        fire: (owner, gun, at, way, velocity, bodies, ground) =>
        {
            if (gun.speed !== Infinity)
            {
                shots.push({ owner, gun, position: at.clone(), velocity: way.clone().multiplyScalar(gun.speed).add(velocity), way: way.clone(), age: 0, clear: at.clone() });
                happened.push({ type: "shot", owner, at: at.clone(), way: way.clone(), velocity: velocity.clone() });
                return;
            }
            const to = at.clone().addScaledVector(way, gun.range);
            const hit = firstHit(bodies, owner, at, to, 0.3, true);
            if (hit) {to.lerpVectors(at, to, hit.at);}
            const landed = ground?.(at, to);
            if (landed)
            {
                to.copy(landed);
                hitGround(owner, gun.harm, landed, way);
            }
            else if (hit) {hurt(hit.body, owner, gun.harm, pointsAt(gun, at.distanceTo(to)), to.clone(), hit.normal);}
            happened.push({ type: "beam", owner, from: at.clone(), to, velocity: velocity.clone() });
        },
        launch: (owner, target, at, nose, velocity) =>
        {
            missiles.push({ owner, target, position: at.clone(), velocity: velocity.clone().addScaledVector(nose, missileTuning.launch), nose: nose.clone(), age: 0, lure: null, lost: false });
            happened.push({ type: "launch", owner, at: at.clone(), velocity: velocity.clone() });
        },
        dropFlares: (owner, { position, orientation }, velocity) =>
        {
            for (let i = 0; i < flareTuning.burst; i++)
            {
                flares.push({ owner, position: position.clone(), velocity: flareWay(i, orientation).multiplyScalar(flareTuning.speed).add(velocity), age: 0 });
            }
            happened.push({ type: "flares", owner, at: position.clone() });
        },
        hurt,
        ram: (body, bodies) =>
        {
            const hit = firstHit(bodies, body.id, body.before.position, body.now.position, ramRadius);
            if (!hit) {return false;}
            const { body: other, normal, at } = hit;
            const into = -closing.subVectors(body.velocity, other.velocity).dot(normal);
            if (into <= 0) {return false;}
            // To where they met, moved on with the other, and off its surface.
            const { position } = body.now;
            position.lerpVectors(body.before.position, position, at).addScaledVector(normal, 0.05);
            next.subVectors(other.now.position, other.before.position);
            position.addScaledVector(next, 1 - at);
            body.velocity.addScaledVector(normal, into * (1 + bounce));
            const spot = position.clone().addScaledVector(normal, -ramRadius);
            hurt(other, body.id, "crash", crashDamage(into), spot, normal);
            hurt(body, other.id, "crash", crashDamage(into), spot.clone(), normal.clone().negate());
            return true;
        },
        events: () =>
        {
            const taken = happened;
            happened = [];
            return taken;
        },
        clear: () =>
        {
            shots.length = 0;
            missiles.length = 0;
            flares.length = 0;
        },
    };
}
