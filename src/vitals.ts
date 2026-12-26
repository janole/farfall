import type { Health, Vitals } from "./combat/damage.ts";
import { mend, ownStrength, strengths, whole } from "./combat/damage.ts";
import type { TrafficKind } from "./routes.ts";

// Shields, hull and heat of the player's ship and of the contacts, each a share from 0 to 1: what
// weapons and collisions (src/combat/) write to and the combat HUD reads. Contacts are whole until
// something hits them. Heat climbs with thrust, more with the boost and with every shot, and cools
// off when they rest. No three.js, so it runs in Node.

/** The player's own state: shields, hull and the heat of its engines and guns, 0 to 1. */
export interface OwnVitals extends Vitals {
    shield: number;
    heat: number;
}

/** Heat at rest, at full thrust and while boosting, and how fast it moves towards them, per second. */
export const heatTuning = { rest: 0.12, thrust: 0.4, boost: 0.95, rise: 0.35, fall: 0.18 };

const own: OwnVitals & Health = { shield: 1, hull: 1, heat: heatTuning.rest, sinceHit: Infinity };
/** The contacts that have been hit, by their route's id. */
const contacts = new Map<number, Health>();

/** The player's shields, hull and heat, for combat to change. */
export function ownVitals(): OwnVitals & Health
{
    return own;
}

/** Makes the player's ship as good as new. */
export function renewOwn(): void
{
    Object.assign(own, whole(ownStrength), { heat: heatTuning.rest });
}

/** A contact's shields and hull by its route's id and kind. */
export function contactVitals(id: number, kind: TrafficKind): Readonly<Vitals>
{
    const { shield, hull } = contacts.get(id) ?? whole(strengths[kind]);
    return { shield, hull };
}

/** A contact's condition for a hit to change. */
export function contactHealth(id: number, kind: TrafficKind): Health
{
    const known = contacts.get(id);
    if (known) {return known;}
    const health = whole(strengths[kind]);
    contacts.set(id, health);
    return health;
}

/** Forgets what happened to a contact, so it is whole again. */
export function renewContact(id: number): void
{
    contacts.delete(id);
}

/** Moves the heat towards what the engines make: `thrust` is the throttle's share, 0 to 1. */
export function stepHeat(vitals: OwnVitals, thrust: number, boosting: boolean, dt: number): void
{
    const goal = boosting ? heatTuning.boost : heatTuning.rest + (heatTuning.thrust - heatTuning.rest) * Math.min(Math.abs(thrust), 1);
    const rate = goal > vitals.heat ? heatTuning.rise : heatTuning.fall;
    const step = rate * dt;
    vitals.heat = Math.abs(goal - vitals.heat) <= step ? goal : vitals.heat + Math.sign(goal - vitals.heat) * step;
}

/** Steps everyone's shields and the player's heat by one flight step. */
export function stepVitals(thrust: number, boosting: boolean, dt: number): void
{
    stepHeat(own, thrust, boosting, dt);
    mend(own, dt);
    for (const health of contacts.values()) {mend(health, dt);}
}

/** Sets the player's or a contact's numbers, for the checks; a contact's are cleared with null. */
export function setVitals(change: { own?: Partial<OwnVitals>; contact?: { id: number; vitals: Vitals | null } }): void
{
    Object.assign(own, change.own);
    if (!change.contact) {return;}
    if (change.contact.vitals) {contacts.set(change.contact.id, { ...change.contact.vitals, sinceHit: Infinity });}
    else {contacts.delete(change.contact.id);}
}
