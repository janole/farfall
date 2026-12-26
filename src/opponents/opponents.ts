import { Quaternion, Vector3 } from "three/webgpu";

import { airShare } from "../bank.ts";
import type { Battle, BattleEvent, Body, GroundTest } from "../combat/battle.ts";
import { crashDamage } from "../combat/damage.ts";
import type { Gun } from "../combat/guns.ts";
import { hulls, reachOf } from "../combat/hulls.ts";
import type { FlightInput, FlightSettings, FlightState, Ship } from "../flight.ts";
import { copyShip, fixedStep, heightAboveGround, makeFlightState, makeShip, referenceBody, stepOther } from "../flight.ts";
import type { FighterKind, Route } from "../routes.ts";
import { isHostile } from "../routes.ts";
import { relative, surfaceDistance } from "../system.ts";
import { fighterRoutes, roster, standDown, standUp } from "../traffic-roster.ts";
import { contactHealth, renewContact } from "../vitals.ts";
import type { WorldVec } from "../world.ts";
import type { Crew, Encounter } from "./encounters.ts";
import { encountersNear } from "./encounters.ts";
import type { Mode, Pilot, Seen } from "./pilot.ts";
import { makePilot, think } from "./pilot.ts";

// The opponents, the `opponents` feature: pirates, and the patrols against them. The one group near
// the player is awake and flies step by step (src/opponents/pilot.ts); every other is only a place
// (src/opponents/encounters.ts) and who has been lost there. A group keeps to its place until the
// player comes close or shoots, then fights until one side is gone, flees or is left behind. Each
// ship takes one of the roster's places for fighters, so lock, HUD, hits and drawing know it as any
// other contact. Combat calls this from its own step. No drawing, so it runs in Node.

/** Every number of the groups in one place, in metres and seconds. */
export const opponentTuning = {
    /** A group wakes up this near and is left alone again this far off; one the ship would race past within these seconds sleeps on. */
    wake: 26_000,
    sleep: 40_000,
    passing: 4,
    /** It attacks within this, and gives up when the player is this far from all of it. */
    engage: 5000,
    leave: 12_000,
    /** One that flees is gone this far from the player or after this long. */
    escaped: 9000,
    fleeing: 30,
    /** How long the lost of a group stay away. */
    lost: 600,
    /** How long a group holds back after destroying the player, and after a jump into its midst. */
    truce: 12,
    /** How many may attack the same ship at once; the others wait beside. */
    attackers: 2,
};

/** What a kind fights with: its gun, and how much of the turn rates its hull allows. */
interface Arms {
    gun: Gun;
    agility: number;
}

const bolt: Gun = { harm: "cannon", points: 11, far: 1, full: 1600, range: 1600, speed: 900, every: 0.16, heat: 0 };
const arms: Readonly<Record<FighterKind, Arms>> = {
    // Quick and light: it strips shields, and leaves hulls to the others.
    Wasp: { gun: { ...bolt, harm: "laser", points: 7 }, agility: 0.9 },
    Raider: { gun: { ...bolt, every: 0.18 }, agility: 0.8 },
    Brute: { gun: { ...bolt, points: 22, every: 0.4 }, agility: 0.6 },
    Patrol: { gun: { ...bolt, every: 0.18 }, agility: 0.85 },
};

const settings: FlightSettings = { mode: "assisted", drive: "combat", steering: "classic", gravity: true, air: true };
const resting: FlightInput = { pitch: 0, yaw: 0, roll: 0, strafe: 0, lift: 0, throttle: 0 };

/** A ship in the air and who flies it. */
interface Fighter {
    route: Route;
    kind: FighterKind;
    /** Its place in its group. */
    member: number;
    hostile: boolean;
    reach: number;
    pilot: Pilot;
    ship: Ship;
    previous: Ship;
    flight: FlightState;
    input: FlightInput;
    /** Seconds until the gun fires again. */
    wait: number;
    /** What the ship is after, by id. */
    target: number | null;
    /** Seconds since it was hit. */
    struck: number;
}

interface Group {
    encounter: Encounter;
    fighters: Fighter[];
    post: Vector3;
    fighting: boolean;
    /** Seconds it still holds back. */
    truce: number;
}

let group: Group | null = null;
/** Who is gone from which group, and until when. */
const losses = new Map<string, { members: Set<number>; until: number }>();
/** The scene time of the last step. */
let now = 0;
let steps = 0;

const nose = new Vector3();
const from = new Vector3();
const up = new Vector3();

function takePlace(kind: FighterKind, taken: readonly Fighter[]): Route | undefined
{
    return fighterRoutes.find(route => route.kind === kind && !taken.some(fighter => fighter.route === route));
}

/** The pose between the last two steps, or a little before or after them by the speed. */
function follow(fighter: Fighter, seconds: number, position: Vector3, velocity: Vector3, orientation: Quaternion): void
{
    const { ship, previous } = fighter;
    const share = (seconds - now) / fixedStep + 1;
    const inside = Math.max(0, Math.min(1, share));
    velocity.lerpVectors(previous.velocity, ship.velocity, inside);
    position.copy(previous.position).lerp(from.copy(ship.position), inside).addScaledVector(velocity, Math.max(-0.2, Math.min(0.2, (share - inside) * fixedStep)));
    orientation.slerpQuaternions(previous.orientation, ship.orientation, inside);
}

function launch(crew: Crew, member: number, seed: number, at: Vector3, orientation: Quaternion, taken: readonly Fighter[]): Fighter | null
{
    const route = takePlace(crew.kind, taken);
    if (!route) {return null;}
    const ship = makeShip(at, orientation);
    ship.velocity.set(0, 0, -90).applyQuaternion(orientation);
    const fighter: Fighter = {
        route, kind: crew.kind, member, hostile: isHostile(crew.kind), reach: reachOf(hulls[crew.kind]), pilot: makePilot(crew.skill, seed + member * 7919),
        ship, previous: makeShip(at, orientation), flight: makeFlightState(), input: resting, wait: 0, target: null, struck: Infinity,
    };
    copyShip(ship, fighter.previous);
    route.course = {
        sample: (seconds, position, velocity, turned) => { follow(fighter, seconds, position, velocity, turned); },
        power: () => fighter.input.boost === true ? 1 : 0.8 * fighter.input.throttle,
    };
    renewContact(route.id);
    standUp(route);
    return fighter;
}

/** Puts a group's ships round its place, spread over its circle. */
function wake(encounter: Encounter, time: number): void
{
    const gone = losses.get(encounter.id);
    if (gone && gone.until <= time) {losses.delete(encounter.id);}
    const missing = losses.get(encounter.id)?.members;
    const fighters: Fighter[] = [];
    const post = new Vector3().copy(encounter.position);
    now = time;
    encounter.crews.forEach((crew, member) =>
    {
        if (missing?.has(member)) {return;}
        const angle = member * 0.45 + (isHostile(crew.kind) ? 0 : Math.PI);
        const at = new Vector3(Math.cos(angle) * 900, member * 40, Math.sin(angle) * 900).add(post);
        const turned = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI - angle);
        const fighter = launch(crew, member, encounter.seed, at, turned, fighters);
        if (fighter) {fighters.push(fighter);}
    });
    group = { encounter, fighters, post, fighting: false, truce: 0 };
}

function remove(fighter: Fighter): void
{
    standDown(fighter.route, Infinity);
    if (group) {group.fighters = group.fighters.filter(other => other !== fighter);}
}

/** Notes that a ship won't be back for a while, whether it was destroyed or got away. */
function lose(fighter: Fighter): void
{
    remove(fighter);
    if (!group) {return;}
    const known = losses.get(group.encounter.id) ?? { members: new Set<number>(), until: 0 };
    known.members.add(fighter.member);
    known.until = now + opponentTuning.lost;
    losses.set(group.encounter.id, known);
}

/** Lets the group near the player go back to being a place, as jumps do. */
export function sleepOpponents(): void
{
    for (const fighter of group?.fighters ?? []) {remove(fighter);}
    group = null;
}

/** Whether any pirate of a group is left at a scene time. */
function anyoneThere({ id, crews }: Encounter, time: number): boolean
{
    const gone = losses.get(id);
    return !gone || gone.until <= time || crews.some(({ kind }, member) => isHostile(kind) && !gone.members.has(member));
}

function distanceTo(ship: Ship, { x, y, z }: WorldVec): number
{
    return Math.hypot(ship.position.x - x, ship.position.y - y, ship.position.z - z);
}

/** Wakes the group the player is getting to and lets one left behind sleep. */
function lookAround(player: Ship, time: number, announce: (text: string) => void): void
{
    const { wake: near, sleep, passing } = opponentTuning;
    if (group)
    {
        const nearest = Math.min(distanceTo(player, group.post), ...group.fighters.map(({ ship }) => distanceTo(player, ship.position)));
        if (nearest > sleep) {sleepOpponents();}
        return;
    }
    if (player.velocity.length() * passing > near) {return;}
    const next = encountersNear(player.position, near).find(encounter => anyoneThere(encounter, time));
    if (!next) {return;}
    wake(next, time);
    const { left } = pirates();
    announce(`${String(left)} ${left === 1 ? "PIRATE" : "PIRATES"} · ${String(Math.round(distanceTo(player, next.position) / 1000))} KM`);
}

/** Moves the group near the player on by a step that ends at a scene time; before it is known what is near for the fight. */
export function moveOpponents(player: Ship, time: number, announce: (text: string) => void): void
{
    steps++;
    if (steps % 30 === 0 || group === null && steps % 10 === 0) {lookAround(player, time, announce);}
    now = time;
    for (const { ship, previous, flight, input } of group?.fighters ?? [])
    {
        copyShip(ship, previous);
        stepOther(ship, flight, input, settings);
    }
}

/** What the group needs from the fight in a step. */
export interface FightStep {
    /** The player's body, and whether it can be fought: neither destroyed nor just back. */
    player: Body;
    open: boolean;
    /** Every body in the fight, the player's as well unless it is destroyed. */
    bodies: readonly Body[];
    battle: Battle;
    ground: GroundTest | undefined;
    announce: (text: string) => void;
}

/** Starts the fight, or ends it when the player has left or all pirates are gone. */
function settle(current: Group, { player, open, announce }: FightStep): void
{
    current.truce = Math.max(0, current.truce - fixedStep);
    const pirates = current.fighters.filter(({ hostile }) => hostile);
    const nearest = Math.min(Infinity, ...pirates.map(({ ship }) => distanceTo(ship, player.now.position)));
    const provoked = current.fighters.some(({ struck }) => struck < 1);
    if (!current.fighting && pirates.length > 0 && open && (nearest < opponentTuning.engage && current.truce === 0 || provoked))
    {
        current.fighting = true;
        announce(pirates.length === 1 ? `${pirates[0]?.kind.toUpperCase() ?? ""} ATTACKING` : `${String(pirates.length)} PIRATES ATTACKING`);
    }
    else if (current.fighting && (pirates.length === 0 || nearest > opponentTuning.leave)) {current.fighting = false;}
}

function escape(current: Group, { player, announce }: FightStep): void
{
    for (const fighter of [...current.fighters])
    {
        const { pilot, ship, kind, hostile } = fighter;
        if (pilot.mode !== "flee" || (pilot.since < opponentTuning.fleeing && distanceTo(ship, player.now.position) < opponentTuning.escaped)) {continue;}
        lose(fighter);
        if (hostile) {announce(`${kind.toUpperCase()} GOT AWAY`);}
    }
}

/** Chooses whom each ship is after: the nearest foe, rather one few are after yet, and keeps to it unless another is much better. */
function findTargets(current: Group, seen: ReadonlyMap<number, Seen>, player: Body, open: boolean): void
{
    const after = new Map<number, number>();
    for (const fighter of current.fighters)
    {
        let [best, bestCost]: [number | null, number] = [null, Infinity];
        const foes = current.fighters.filter(({ hostile }) => hostile !== fighter.hostile).map(({ route }) => route.id);
        if (fighter.hostile && open) {foes.push(player.id);}
        for (const id of foes)
        {
            const foe = seen.get(id);
            if (!foe) {continue;}
            const cost = distanceTo(fighter.ship, foe.position) + 900 * (after.get(id) ?? 0) - (fighter.target === id ? 700 : 0);
            if (cost < bestCost) {[best, bestCost] = [id, cost];}
        }
        fighter.target = best;
        if (best !== null) {after.set(best, (after.get(best) ?? 0) + 1);}
    }
}

/** Who has a turn to attack: of those after the same ship, the ones already at it first, then the nearest. */
function takeTurns(current: Group, seen: ReadonlyMap<number, Seen>): Set<Fighter>
{
    const turns = new Set<Fighter>();
    const attacking: Partial<Record<Mode, number>> = { attack: -3000, close: -800 };
    for (const target of new Set(current.fighters.map(fighter => fighter.target)))
    {
        const place = target === null ? undefined : seen.get(target)?.position;
        if (!place) {continue;}
        const cost = ({ ship, pilot }: Fighter): number => distanceTo(ship, place) + (attacking[pilot.mode] ?? 0);
        current.fighters.filter(fighter => fighter.target === target && fighter.pilot.mode !== "flee").sort((a, b) => cost(a) - cost(b))
            .slice(0, opponentTuning.attackers).forEach(fighter => { turns.add(fighter); });
    }
    return turns;
}

/** Straight up and the least height over the ground here and where the ship is heading, or null far from any. */
function groundUnder({ position, velocity }: Ship): { up: Vector3; height: number } | null
{
    if (surfaceDistance(referenceBody(), position) > 20_000) {return null;}
    up.copy(relative(referenceBody(), position)).normalize();
    // The sinking is the pilot's to reckon with, so it looks along the level.
    from.copy(velocity).projectOnPlane(up);
    const height = Math.min(...[0, 1.5, 3].map(ahead => heightAboveGround(nose.copy(position).addScaledVector(from, ahead))));
    return { up, height };
}

/** Puts back what a collision did to a body into the ship that flies. */
function knock({ ship }: Fighter, body: Body): void
{
    Object.assign(ship.position, { x: body.now.position.x, y: body.now.position.y, z: body.now.position.z });
    ship.velocity.copy(body.velocity);
}

/** One step of the group's part in the fight: who is after whom, what each pilot does next, their shots, and what they run into. */
export function fightOpponents(step: FightStep): void
{
    const current = group;
    if (!current) {return;}
    settle(current, step);
    escape(current, step);
    const { player, bodies, battle, open, ground } = step;
    const near = new Map(bodies.map(body => [body.id, body]));
    const views = new Map<number, Seen>();
    for (const { id, now: { position, orientation }, velocity, reach, health } of bodies)
    {
        if (health.hull > 0) {views.set(id, { id, position, velocity, orientation, reach, stance: "other" });}
    }
    if (current.fighting) {findTargets(current, views, player, open);}
    else {current.fighters.forEach(fighter => { fighter.target = null; });}
    const turns = takeTurns(current, views);
    const rammed = new Set<Body>([player]);
    for (const fighter of current.fighters)
    {
        const { route, kind, ship, flight, pilot, hostile, reach } = fighter;
        const body = near.get(route.id);
        const { gun, agility } = arms[kind];
        if (!body)
        {
            // Out of the fight's reach it flies back to its place.
            fighter.input = think(pilot, ship, { others: [], target: null, turn: false, hull: 1, hit: false, hunted: false, gun, reach, agility, ground: groundUnder(ship), post: current.post }, false, fixedStep).input;
            continue;
        }
        if (body.health.hull <= 0) {continue;}
        fighter.struck += fixedStep;
        rammed.add(body);
        if (flight.impact > 0) {battle.hurt(body, null, "crash", crashDamage(flight.impact), body.now.position.clone(), nose.copy(ship.velocity).normalize().clone());}
        if (battle.ram(body, bodies.filter(other => !rammed.has(other)))) {knock(fighter, body);}

        const others = [...views.values()].filter(({ id }) => id !== route.id);
        for (const other of others)
        {
            const friend = other.id === player.id ? false : current.fighters.find(({ route: { id } }) => id === other.id)?.hostile;
            other.stance = friend === undefined ? "other" : friend === hostile ? "friend" : "foe";
        }
        const orders = think(pilot, ship, {
            others, target: fighter.target === null ? null : views.get(fighter.target) ?? null, turn: turns.has(fighter), hull: body.health.hull, hit: fighter.struck < 0.5,
            hunted: battle.missiles.some(({ target, lost, lure }) => target === route.id && !lost && !lure), gun, reach, agility, ground: groundUnder(ship), post: current.post,
        }, airShare(flight.reference, ship.position) > 0.3, fixedStep);
        fighter.input = orders.input;
        fighter.wait -= fixedStep;
        nose.set(0, 0, -1).applyQuaternion(ship.orientation);
        from.copy(nose).multiplyScalar(reach * 0.6).add(body.now.position);
        if (orders.shoot && fighter.wait <= 0)
        {
            fighter.wait = gun.every;
            battle.fire(route.id, gun, from, orders.shoot, ship.velocity, bodies, ground);
        }
        // One missile at a time for the player to deal with.
        if (orders.missile && fighter.target !== null && !battle.missiles.some(({ target }) => target === fighter.target)) {battle.launch(route.id, fighter.target, from, nose, ship.velocity);}
        if (orders.flares) {battle.dropFlares(route.id, body.now, ship.velocity);}
    }
}

/** What a hit or a loss means to the group. */
export function tellOpponents(event: BattleEvent, player: number): void
{
    if (!group || (event.type !== "hit" && event.type !== "destroyed")) {return;}
    if (event.type === "destroyed" && event.id === player)
    {
        group.fighting = false;
        group.truce = opponentTuning.truce;
        return;
    }
    const fighter = group.fighters.find(({ route }) => route.id === event.id);
    if (!fighter) {return;}
    if (event.type === "destroyed") {lose(fighter);}
    else if (event.by === player || roster[event.by]?.kind !== fighter.kind) {fighter.struck = 0;}
}

/** How many pirates of the group near the player are left, and whether they fight. */
export function pirates(): { left: number; fighting: boolean }
{
    return { left: group?.fighters.filter(({ hostile }) => hostile).length ?? 0, fighting: group?.fighting ?? false };
}

/** Starts a fight ahead of a ship with a make-up of one's own, for the checks. */
export function startFight(ship: Ship, crews: readonly Crew[], time: number, distance = 3000): void
{
    sleepOpponents();
    losses.delete("check");
    const { x, y, z } = nose.set(0, 0, -distance).applyQuaternion(ship.orientation).add(from.copy(ship.position));
    wake({ id: "check", position: { x, y, z }, crews, seed: 1 }, time);
}

/** The ships of the group near the player, for the checks. */
export function opponentsNow(): { id: number; kind: FighterKind; mode: Mode; hull: number; target: number | null; position: WorldVec }[]
{
    return (group?.fighters ?? []).map(({ route, kind, pilot, target, ship }) => ({ id: route.id, kind, mode: pilot.mode, hull: contactHealth(route.id, kind).hull, target, position: { ...ship.position } }));
}
