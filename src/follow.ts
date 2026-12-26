import type { FlightInput, FlightSettings, Ship, Steer } from "./flight.ts";
import type { Guide } from "./guidance.ts";
import { adjustOffset, guide, makeSteer, setStation, spacing, startGuide } from "./guidance.ts";
import type { Route } from "./routes.ts";
import { makeMotion, sampleMotion } from "./routes.ts";

// The lock on a traffic contact and the automatic flight to it. L locks the contact nearest the
// sight and cycles the others in view, then clears; J follows the lock (acquiring one first if
// needed) and hands back; U switches between trailing and alongside while following, where slide
// and rise move the station. Deliberate stick, throttle or slide input takes over on the next
// step. The lock is by route, so it outlives the contact's model, the camera and leaving the view,
// until the contact is out of tracking range. Every change comes back as a short notice.

/** What the pilot did this frame besides the axes: steered (stick, mouse, roll, throttle) or slid and rose. */
export interface PilotIntent {
    steer: boolean;
    translate: boolean;
}

/** A contact the lock could take, how far off the sight it is in radians and its distance in metres. */
export interface Candidate {
    route: Route;
    angle: number;
    distance: number;
}

/** What the lock is doing, for the HUD. */
export type FollowState = "none" | "lock" | "approach" | "follow" | "formation";

/** Two contacts this close in angle off the sight count as level, and the nearer wins, in radians. */
const tie = 0.01;

let locked: Route | null = null;
let cycle: Route[] = [];
let active: Guide | null = null;
let holding = false;
const steer = makeSteer();
const motion = makeMotion();

/** The locked route, or null. */
export function lockedRoute(): Route | null
{
    return locked;
}

/** Whether automatic flight is on. */
export function guiding(): boolean
{
    return active !== null;
}

/** What the lock is doing. */
export function followState(): FollowState
{
    if (!locked) {return "none";}
    if (!active) {return "lock";}
    if (!holding) {return "approach";}
    return active.station === "alongside" ? "formation" : "follow";
}

/** The guidance's distance to its station in metres, or null when not guiding, for the checks. */
export function stationError(): number | null
{
    return active?.error ?? null;
}

/** The guidance's distance to its station's place before the wander in metres, or null when not guiding, for the checks. */
export function stationDrift(): number | null
{
    return active?.nominal ?? null;
}

function order(candidates: readonly Candidate[]): Route[]
{
    return [...candidates]
        .sort((a, b) => (Math.abs(a.angle - b.angle) < tie ? a.distance - b.distance : a.angle - b.angle))
        .map(c => c.route);
}

function name(route: Route): string
{
    return route.kind.toUpperCase();
}

function lockOn(route: Route): string
{
    active = null;
    locked = route;
    return `LOCK ${name(route)}`;
}

/** Locks a route however far off the sight it is. */
export function lockRoute(route: Route): string
{
    cycle = [route];
    return lockOn(route);
}

/** Clears the lock and automatic flight, as jumps and resets do; returns whether there was a lock. */
export function releaseLock(): boolean
{
    const had = locked !== null;
    locked = null;
    active = null;
    cycle = [];
    return had;
}

/** L: locks the contact nearest the sight, or the next one in view, then clears. */
export function pressLock(candidates: readonly Candidate[]): string
{
    if (!locked)
    {
        cycle = order(candidates);
        const first = cycle[0];
        return first ? lockOn(first) : "NO CONTACT IN VIEW";
    }
    const visible = new Set(candidates.map(c => c.route));
    const next = cycle.slice(cycle.indexOf(locked) + 1).find(route => visible.has(route));
    if (next) {return lockOn(next);}
    releaseLock();
    return "LOCK CLEARED";
}

/** J: follows the lock, acquiring one first if there is none, or hands back with the lock kept. */
export function pressFollow(candidates: readonly Candidate[], ship: Ship, time: number, settings: FlightSettings): string
{
    if (active)
    {
        active = null;
        return "MANUAL · LOCK HELD";
    }
    if (!locked)
    {
        cycle = order(candidates);
        const first = cycle[0];
        if (!first) {return "NO CONTACT IN VIEW";}
        locked = first;
    }
    if (settings.mode !== "assisted") {return `LOCK ${name(locked)} · FOLLOW NEEDS FA ON (M)`;}
    const started = startGuide(locked, "trail", ship, time);
    if (typeof started === "string") {return `LOCK ${name(locked)} · CAN'T FOLLOW, ${started}`;}
    active = started;
    holding = false;
    return `FOLLOW ${name(locked)}`;
}

/** U: switches between trailing and alongside while following. */
export function pressFormation(ship: Ship, time: number): string
{
    if (!active) {return locked ? "FORMATION NEEDS FOLLOW (J)" : "NO LOCK";}
    setStation(active, active.station === "trail" ? "alongside" : "trail", ship, time);
    holding = false;
    return active.station === "alongside" ? "FORMATION" : "TRAIL";
}

/** Ends automatic flight with the lock kept, as zero throttle does; returns whether it was on. */
export function takeOver(): boolean
{
    const was = active !== null;
    active = null;
    return was;
}

/** One step of the lock: drops it out of range, hands back on deliberate input and otherwise returns the guidance's steer. */
export function stepFollow(ship: Ship, time: number, input: FlightInput, intent: PilotIntent, settings: FlightSettings): { steer?: Steer; notice?: string }
{
    if (!locked) {return {};}
    sampleMotion(locked, time, motion);
    const { x, y, z } = ship.position;
    if (Math.hypot(motion.position.x - x, motion.position.y - y, motion.position.z - z) > locked.range)
    {
        releaseLock();
        return { notice: "LOCK LOST · OUT OF RANGE" };
    }
    if (!active) {return {};}
    if (settings.mode !== "assisted")
    {
        active = null;
        return { notice: "MANUAL · FA OFF" };
    }
    const alongside = active.station === "alongside";
    if (intent.steer || (intent.translate && !alongside))
    {
        active = null;
        return { notice: "MANUAL" };
    }
    if (alongside) {adjustOffset(active, input.strafe, input.lift);}
    const result = guide(active, ship, time, steer);
    if (typeof result === "string")
    {
        active = null;
        return { notice: `FOLLOW OFF · ${result}` };
    }
    // Holding until well off the station again, so the HUD doesn't flicker between the two.
    holding = active.settled || (holding && active.error < 0.3 * spacing(locked.kind).trail);
    return { steer: result };
}
