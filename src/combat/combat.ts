import type { Quaternion } from "three/webgpu";
import { Vector3 } from "three/webgpu";

import type { FlightInput, FlightSettings, Ship } from "../flight.ts";
import { copyShip, fixedStep, groundImpact, heightAboveGround, isLanded, makeShip } from "../flight.ts";
import { lockedRoute, lockRoute, releaseLock } from "../follow.ts";
import { fightOpponents, moveOpponents, pirates, sleepOpponents, tellOpponents } from "../opponents/opponents.ts";
import type { Route } from "../routes.ts";
import { isHostile, trafficSpans } from "../routes.ts";
import { droneRoute, missingTime, roster, sentOut, standDown } from "../traffic-roster.ts";
import { ownVitals, renewContact, renewOwn } from "../vitals.ts";
import type { BattleEvent, Body, GroundTest } from "./battle.ts";
import { createBattle } from "./battle.ts";
import { crashDamage, ownStrength } from "./damage.ts";
import { calmDrone, droneOut, provokeDrone, recallDrone, sendDrone, stepDrone } from "./drone.ts";
import type { GunName } from "./guns.ts";
import { aimPoint, guns, makeTrigger, onTarget, pullTrigger } from "./guns.ts";
import { ownBoxes, reachOf } from "./hulls.ts";
import type { Missile, Rack } from "./missiles.ts";
import { flareTuning, fullRack, missileTuning, reloadRack, seek } from "./missiles.ts";
import { bodiesNear } from "./targets.ts";

// The fight as the game sees it, the `combat` feature: the player's guns, missiles and flares, what
// running into something costs, being destroyed and coming back, all stepped right after the flight
// model. Everything in flight and every hit is the battle's (src/combat/battle.ts), what can be hit
// near the player comes from src/combat/targets.ts, whoever else fights from src/opponents/, and what a fight looks like is drawn from the
// events this passes on (src/combat/effects.ts). Weapons work in the combat drive only. No drawing,
// so it runs in Node.

/** The player's id among the bodies; contacts have their route's. */
export const ownId = -1;

/** Seconds from being destroyed to coming back, and how long nothing can harm the ship then. */
const downTime = 3.2;
const safeTime = 2.5;
/** Shots can meet the ground only when the ship is below this height, in metres. */
const groundReach = 12_000;
/** Where the guns and the missiles leave the ship, right or left of its middle, up and back, in metres. */
const muzzle = { side: 3.2, up: -0.35, back: -3 };
const rail = { side: 2, up: -0.9, back: -2 };
/** Without a lock in reach the two guns' shots cross this far ahead, in metres. */
const crossing = 900;

/** An event and the scene time it happened at. */
export type TimedEvent = BattleEvent & { time: number };
/** The most events kept for the picture when nothing is drawn meanwhile. */
const mostEvents = 400;

const battle = createBattle();
const trigger = makeTrigger();
let gun: GunName = "laser";
let missiles: Rack = fullRack(missileTuning);
let flares: Rack = fullRack(flareTuning);
let seeker = 0;
let side: 1 | -1 = 1;
/** Seconds since the ship was destroyed, or null while it flies. */
let down: number | null = null;
let safe = 0;
let wasFiring = false;
/** Orders waiting for the next step. */
const orders = { missile: false, flares: false };
let events: TimedEvent[] = [];
let near: readonly Body[] = [];
const spot = makeShip({ x: 0, y: 0, z: 0 });

const own: Body = {
    id: ownId, boxes: ownBoxes, reach: reachOf(ownBoxes), strength: ownStrength, health: ownVitals(),
    before: { position: new Vector3(), orientation: makeShip({ x: 0, y: 0, z: 0 }).orientation },
    now: { position: new Vector3(), orientation: makeShip({ x: 0, y: 0, z: 0 }).orientation },
    velocity: new Vector3(),
};

const nose = new Vector3();
const offset = new Vector3();
const drift = new Vector3();
const aim = new Vector3();
const from = new Vector3();
const way = new Vector3();

/** Whether the ship is destroyed and not back yet. */
export function isDown(): boolean
{
    return down !== null;
}

/** Notes where the ship is as the spot to come back to, as dropping out into the combat drive and jumps do. */
export function markSpot(ship: Ship): void
{
    copyShip(ship, spot);
}

/** Ends the fight, as jumps and getting out do: nothing is left in flight, the drone is taken away and the opponents stay behind. */
export function clearCombat(): void
{
    battle.clear();
    recallDrone();
    sleepOpponents();
    const locked = lockedRoute();
    if (locked && sentOut(locked)) {releaseLock();}
    seeker = 0;
    orders.missile = false;
    orders.flares = false;
}

function pose(body: Body, ship: Ship, previous: Ship): void
{
    body.before.position.copy(previous.position);
    body.before.orientation.copy(previous.orientation);
    body.now.position.copy(ship.position);
    body.now.orientation.copy(ship.orientation);
    body.velocity.copy(ship.velocity);
    body.safe = safe > 0;
}

/** Finds the ground on a straight way by halving it, once its end is below. */
const findGround: GroundTest = (start, end) =>
{
    // A long way is looked at in pieces, so a beam doesn't pass through a hill.
    const pieces = Math.min(16, Math.ceil(start.distanceTo(end) / 120));
    const at = new Vector3();
    for (let i = 1; i <= pieces; i++)
    {
        if (heightAboveGround(at.lerpVectors(start, end, i / pieces)) > 0) {continue;}
        let [low, high] = [(i - 1) / pieces, i / pieces];
        for (let halving = 0; halving < 6; halving++)
        {
            const middle = (low + high) / 2;
            if (heightAboveGround(at.lerpVectors(start, end, middle)) > 0) {low = middle;}
            else {high = middle;}
        }
        return at.lerpVectors(start, end, high);
    }
    return null;
};

/** Where something on the ship is in the world, `out` metres to the side it is on. */
function mount({ position, orientation }: { position: Vector3; orientation: Quaternion }, place: typeof muzzle, right: 1 | -1, target: Vector3): Vector3
{
    return target.set(place.side * right, place.up, place.back).applyQuaternion(orientation).add(position);
}

/** The locked contact's body, if it is near enough to fight. */
function lockedBody(): Body | undefined
{
    const id = lockedRoute()?.id;
    return id === undefined ? undefined : near.find(body => body.id === id);
}

function spanOf(id: number): number
{
    const kind = roster[id]?.kind;
    return kind ? trafficSpans[kind] : 0;
}

/** Fires the gun along the nose, or onto the lock's aim point when the nose is nearly there. */
function fireGun(ground: GroundTest | undefined): void
{
    const target = lockedBody();
    mount(own.now, muzzle, trigger.side, from);
    way.copy(nose).multiplyScalar(crossing).add(own.now.position).sub(from);
    if (target)
    {
        offset.subVectors(target.now.position, own.now.position);
        drift.subVectors(target.velocity, own.velocity);
        const reachable = aimPoint(guns[gun], offset, drift, aim);
        if (reachable && onTarget(nose, aim, spanOf(target.id)) && aimPoint(guns[gun], offset.subVectors(target.now.position, from), drift, aim)) {way.copy(aim);}
        else if (reachable) {way.copy(nose).multiplyScalar(aim.length()).add(own.now.position).sub(from);}
    }
    battle.fire(ownId, guns[gun], from, way.normalize(), own.velocity, near, ground);
}

function stepWeapons(held: boolean, armed: boolean, ground: GroundTest | undefined, announce: (text: string) => void): void
{
    if (held && !wasFiring && !armed) {announce("WEAPONS NEED THE COMBAT DRIVE (Z)");}
    wasFiring = held;
    const wasHot = trigger.overheated;
    if (pullTrigger(trigger, guns[gun], ownVitals(), held && armed, fixedStep)) {fireGun(ground);}
    if (trigger.overheated && !wasHot) {announce("GUNS OVERHEATED");}

    const target = armed ? lockedBody() : undefined;
    seeker = seek(seeker, nose, target ? offset.subVectors(target.now.position, own.now.position) : null, fixedStep);
    reloadRack(missiles, missileTuning, fixedStep);
    reloadRack(flares, flareTuning, fixedStep);
    if (orders.missile) {launchMissile(armed, target, announce);}
    if (orders.flares)
    {
        if (flares.left > 0)
        {
            flares.left--;
            battle.dropFlares(ownId, own.now, own.velocity);
        }
        else {announce("NO FLARES LEFT");}
    }
    orders.missile = false;
    orders.flares = false;
}

/** Launches a missile, or says why it can't. */
function launchMissile(armed: boolean, target: Body | undefined, announce: (text: string) => void): void
{
    if (!armed) {announce("WEAPONS NEED THE COMBAT DRIVE (Z)");}
    else if (missiles.left === 0) {announce("NO MISSILES LEFT");}
    else if (!target) {announce("MISSILES NEED A LOCK (L)");}
    else if (seeker < 1) {announce("SEEKER NOT LOCKED YET");}
    else
    {
        missiles.left--;
        side = side === 1 ? -1 : 1;
        battle.launch(ownId, target.id, mount(own.now, rail, side, from), nose, own.velocity);
    }
}

/** The nearest pirate in the fight, or null. */
export function nearestPirate(): Route | null
{
    const away = (body: Body): number => body.now.position.distanceTo(own.now.position);
    const nearest = near.filter(({ id, health }) => health.hull > 0 && isHostile(roster[id]?.kind ?? "Drone")).sort((a, b) => away(a) - away(b))[0];
    return (nearest && roster[nearest.id]) ?? null;
}

/** What a hit means for the game: the drone shoots back, whatever is destroyed is gone for a while, and so is the player. */
function follow(event: BattleEvent, time: number, announce: (text: string) => void): void
{
    if (event.type === "hit" && event.id === droneRoute.id && event.by === ownId) {provokeDrone();}
    tellOpponents(event, ownId);
    if (event.type !== "destroyed") {return;}
    if (event.id === ownId)
    {
        down = 0;
        calmDrone();
        announce("SHIP DESTROYED");
        return;
    }
    const route: Route | undefined = roster[event.id];
    if (!route) {return;}
    standDown(route, sentOut(route) ? Infinity : time + missingTime);
    if (route === droneRoute) {calmDrone();}
    renewContact(route.id);
    if (lockedRoute() === route)
    {
        releaseLock();
        const next = isHostile(route.kind) ? nearestPirate() : null;
        if (next) {lockRoute(next);}
    }
    const clear = isHostile(route.kind) && pirates().left === 0;
    if (event.by === ownId || clear) {announce(`${route.kind.toUpperCase()} DESTROYED${clear ? " · ALL CLEAR" : ""}`);}
}

/** What a step of the fight needs from the game. */
export interface CombatStep {
    ship: Ship;
    /** The ship before the step. */
    previous: Ship;
    input: FlightInput;
    settings: FlightSettings;
    /** The scene time at the end of the step. */
    time: number;
    announce: (text: string) => void;
    /** Puts the ship at rest where it was at the spot to come back to. */
    comeBack: (spot: Ship) => void;
}

/** One step of the fight, after the flight model's: whatever is in flight moves on, hits land and the weapons fire. */
export function stepCombat({ ship, previous, input, settings, time, announce, comeBack }: CombatStep): void
{
    safe = Math.max(0, safe - fixedStep);
    pose(own, ship, previous);
    moveOpponents(ship, time, announce);
    near = bodiesNear(ship.position, time, fixedStep);
    const ground = heightAboveGround(ship.position) < groundReach ? findGround : undefined;
    const flying = down === null;
    const bodies = flying ? [...near, own] : near;
    battle.step(fixedStep, bodies, ground);
    if (flying)
    {
        const impact = groundImpact();
        if (impact > 0)
        {
            const up = own.velocity.clone().normalize();
            battle.hurt(own, null, "crash", crashDamage(impact), own.now.position.clone().addScaledVector(up, -2), up);
        }
        if (battle.ram(own, near))
        {
            Object.assign(ship.position, { x: own.now.position.x, y: own.now.position.y, z: own.now.position.z });
            ship.velocity.copy(own.velocity);
        }
        nose.set(0, 0, -1).applyQuaternion(ship.orientation);
        stepWeapons(input.fire === true, settings.drive === "combat" && !isLanded(), ground, announce);
        const drone = near.find(({ id }) => id === droneRoute.id);
        if (drone) {stepDrone(drone, own, battle, bodies, fixedStep);}
    }
    fightOpponents({ player: own, open: flying && own.health.hull > 0 && safe === 0, bodies, battle, ground, announce });
    const taken = battle.events();
    for (const event of taken) {follow(event, time, announce);}
    events.push(...taken.map(event => ({ ...event, time })));
    if (events.length > mostEvents) {events = events.slice(-mostEvents);}
    if (down === null) {return;}
    down += fixedStep;
    if (down < downTime) {return;}
    down = null;
    battle.clear();
    renewOwn();
    refit();
    comeBack(spot);
    safe = safeTime;
}

/** Fills the racks and cools the guns. */
function refit(): void
{
    missiles = fullRack(missileTuning);
    flares = fullRack(flareTuning);
    Object.assign(trigger, makeTrigger());
    seeker = 0;
}

/** Switches to the other gun. */
export function switchGun(): string
{
    gun = gun === "laser" ? "cannon" : "laser";
    return gun === "laser" ? "LASER" : "CANNON";
}

/** Asks for a missile or flares in the next step. */
export function order(what: "missile" | "flares"): void
{
    orders[what] = down === null;
}

/** Sends the practice drone out ahead and locks it, or takes it away; returns whether it is out now and what to say. */
export function toggleDrone(ship: Ship, time: number): { out: boolean; notice: string }
{
    if (droneOut(time) && near.some(({ id }) => id === droneRoute.id))
    {
        if (lockedRoute() === droneRoute) {releaseLock();}
        recallDrone();
        return { out: false, notice: "PRACTICE DRONE RECALLED" };
    }
    renewContact(droneRoute.id);
    sendDrone(ship, time);
    lockRoute(droneRoute);
    return { out: true, notice: "PRACTICE DRONE AHEAD" };
}

/** The weapons as the HUD shows them. */
export interface WeaponsView {
    gun: GunName;
    overheated: boolean;
    missiles: number;
    flares: number;
    /** The seeker's lock from 0 to 1. */
    seeker: number;
}

/** The weapons now. */
export function weapons(): WeaponsView
{
    return { gun, overheated: trigger.overheated, missiles: missiles.left, flares: flares.left, seeker };
}

/** What is in flight, for the picture. */
export const inFlight = { shots: battle.shots, missiles: battle.missiles, flares: battle.flares };

/** The missiles coming for the player, which flares may still draw off. */
export function incoming(): Missile[]
{
    return battle.missiles.filter(({ target, lost, lure }) => target === ownId && !lost && !lure);
}

/** Takes what happened since the last frame. */
export function takeEvents(): TimedEvent[]
{
    const taken = events;
    events = [];
    return taken;
}

/** Puts a number of shots in flight in a cone ahead of a ship, harming nothing on the way, for the checks to time. */
export function volley(ship: Ship, count: number): void
{
    for (let i = 0; i < count; i++)
    {
        way.set(0.18 * Math.sin(i * 2.4) * Math.sqrt(i / count), 0.18 * Math.cos(i * 2.4) * Math.sqrt(i / count), -1).normalize().applyQuaternion(ship.orientation);
        from.copy(ship.position).addScaledVector(way, 40 + 10 * (i % 30));
        battle.fire(ownId, guns.cannon, from, way, ship.velocity, []);
    }
}

/** Shows a number of ships blown up side by side ahead of a ship, harming nothing, for the checks to time. */
export function blasts(ship: Ship, count: number, time: number): void
{
    for (let i = 0; i < count; i++)
    {
        const at = new Vector3((i - (count - 1) / 2) * 60, 10, -160).applyQuaternion(ship.orientation).add(from.copy(ship.position));
        events.push({ type: "destroyed", id: droneRoute.id, by: null, at, velocity: ship.velocity.clone(), time });
    }
}
