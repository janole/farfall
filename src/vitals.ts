import type { TrafficKind } from "./routes.ts";

// Shields, hull and heat as the combat HUD reads them, each a share from 0 to 1. There is no
// damage yet: the player's shields and hull stay full and contacts are whole, unless a check sets
// them (window.farfall.setVitals) to show the HUD as it will look in a fight; weapons and damage
// will write here later. Heat is real already: it climbs with thrust and more with the boost and
// cools off when the engines rest. No three.js, so it runs in Node.

/** How whole a ship is: shields (null for a hull without any) and hull, 0 to 1. */
export interface Vitals {
    shield: number | null;
    hull: number;
}

/** The player's own state: shields, hull and the heat of its engines, 0 to 1. */
export interface OwnVitals extends Vitals {
    shield: number;
    heat: number;
}

/** Which traffic carries shields: freighters, aircraft and the stations in orbit fly without. */
const shielded: Readonly<Record<TrafficKind, boolean>> = { Satellite: false, Relay: true, Freighter: true, Aircraft: false };

/** Heat at rest, at full thrust and while boosting, and how fast it moves towards them, per second. */
export const heatTuning = { rest: 0.12, thrust: 0.4, boost: 0.95, rise: 0.35, fall: 0.18 };

const own: OwnVitals = { shield: 1, hull: 1, heat: heatTuning.rest };
const contacts = new Map<number, Vitals>();

/** The player's shields, hull and heat. */
export function ownVitals(): Readonly<OwnVitals>
{
    return own;
}

/** A contact's shields and hull by its route's id and kind. */
export function contactVitals(id: number, kind: TrafficKind): Readonly<Vitals>
{
    return contacts.get(id) ?? { shield: shielded[kind] ? 1 : null, hull: 1 };
}

/** Moves the heat towards what the engines make: `thrust` is the throttle's share, 0 to 1. */
export function stepHeat(vitals: OwnVitals, thrust: number, boosting: boolean, dt: number): void
{
    const goal = boosting ? heatTuning.boost : heatTuning.rest + (heatTuning.thrust - heatTuning.rest) * Math.min(Math.abs(thrust), 1);
    const rate = goal > vitals.heat ? heatTuning.rise : heatTuning.fall;
    const step = rate * dt;
    vitals.heat = Math.abs(goal - vitals.heat) <= step ? goal : vitals.heat + Math.sign(goal - vitals.heat) * step;
}

/** Steps the player's heat by one flight step. */
export function stepOwnVitals(thrust: number, boosting: boolean, dt: number): void
{
    stepHeat(own, thrust, boosting, dt);
}

/** Sets the player's or a contact's numbers, for the checks until there is damage; a contact's are cleared with null. */
export function setVitals(change: { own?: Partial<OwnVitals>; contact?: { id: number; vitals: Vitals | null } }): void
{
    Object.assign(own, change.own);
    if (!change.contact) {return;}
    if (change.contact.vitals) {contacts.set(change.contact.id, { ...change.contact.vitals });}
    else {contacts.delete(change.contact.id);}
}
