import { airDensity } from "./flight.ts";
import { speedLimit } from "./speed.ts";

// The way out to space and back down to the ground, as the HUD's arc tells it: whether the ship is
// on one, the steps along it and which of them it has reached, and the moments of leaving the ground
// and standing on it again. A trip needs a height that would soon double or halve, so flights
// between towns stay free of it, and it ends once the ship has stopped gaining for a while, so a
// short dip changes nothing. Nothing here touches the page, so it runs in Node.

/** Below this height above the ground a landing is in its approach, in metres: where the radar altimeter starts. */
export const approachHeight = 1500;
/** Flights that stay below this height are only hops, in metres. */
const wayUp = 10_000;
/** How far ahead the ship's climb is carried on to see where it leads, in seconds. */
const lookAhead = 30;
/** How far above the edge of space a fall already counts as a landing, as a share of its height. */
const fallFrom = 1.5;
/** How long a climb or fall must last to start a trip, how long without one ends it, and how long it stays after its end, in seconds. */
const [startTime, stallTime, restTime] = [1, 4, 2.5];
/** A climb or fall slower than this share of the speed, or than this in m/s, is level flight. */
const levelShare = 0.1;
const leastClimb = 0.5;
const fadeTime = 0.5;
/** Max-Q has been passed once the ship is beyond where it was expected and the pressure down to this share of its peak; before that it may only have slowed down for a moment. */
const pastPeak = 0.9;
/** Leaving the ground means getting this high, and not finding the ship much higher at once, in metres. */
const [hopHeight, hopLimit] = [5, 30];
/** How long the word at liftoff and touchdown shows, in seconds. */
export const wordTime = 2.6;

/** Heights above the ground below the ship that matter on the way, in metres; null for what a body lacks. */
export interface Way {
    space: number;
    air: number | null;
    clouds: number | null;
}

/** What a trip is told from. */
export interface TripReadings {
    body: string;
    /** Null where there is no ground to leave. */
    way: Way | null;
    height: number;
    climb: number;
    speed: number;
    /** Air density relative to the ground's times speed squared. */
    pressure: number;
    landed: boolean;
}

/** One of the marks along the way. */
export interface TripStep {
    name: "Approach" | "Clouds" | "Max-Q" | "Edge of the air" | "Space";
    at: number;
    reached: boolean;
    /** Seconds since it was reached during this trip; Infinity if it wasn't. */
    age: number;
}

/** A trip as the HUD shows it. */
export interface Trip {
    kind: "climb" | "landing";
    /** How much of it shows, from 0 to 1. */
    shown: number;
    height: number;
    way: Way;
    /** From the ground up. */
    steps: readonly TripStep[];
}

/** What the HUD shows of trips in a frame. */
export interface TripView {
    trip: Trip | null;
    /** The word for having just left the ground or come to stand on it, and for how many seconds it has shown. */
    word: { text: "Liftoff" | "Touchdown"; age: number } | null;
}

/** A height's share of the way to space, stretched near the ground, where a trip spends most of its time. */
export function heightShare(height: number, space: number): number
{
    return Math.min(1, Math.asinh(Math.max(height, 0) / 1000) / Math.asinh(space / 1000));
}

/** Where the pressure peaks for a ship at the speed limit, in metres; every air thins alike. */
function limitPeak(): number
{
    let [best, most] = [0, 0];
    for (let height = 0, density = 1; density > 0; height += 100)
    {
        density = airDensity(height);
        const pressure = density * speedLimit(height) ** 2;
        if (pressure > most) {[best, most] = [height, pressure];}
    }
    return best;
}

/** The height the pressure is expected to peak at. */
export const expectedPeak = limitPeak();

/** Which trip the ship's climb or fall amounts to, if any. */
function heading({ way, height, climb }: TripReadings): Trip["kind"] | null
{
    if (!way) {return null;}
    const soon = height + climb * lookAhead;
    if (height > approachHeight && height < way.space && soon > Math.max(wayUp, 2 * height)) {return "climb";}
    if (height > wayUp && height < way.space * fallFrom && soon < height / 2) {return "landing";}
    return null;
}

/** Watches the ship for trips; the returned function takes each frame's readings with the scene's time in seconds. */
export function createTripWatch(): (readings: TripReadings, time: number) => TripView
{
    let last = 0;
    let body = "";
    let kind: Trip["kind"] | null = null;
    let on = false;
    let shown = 0;
    /** How long another trip has been asking to start, and how long this one has been level or at its end. */
    let [asking, level, resting] = [0, 0, 0];
    let peak = { at: 0, pressure: 0, passed: false };
    let reached = new Map<TripStep["name"], number>();
    let word: { text: "Liftoff" | "Touchdown"; at: number } | null = null;
    let [grounded, aloft] = [false, false];

    const start = (next: Trip["kind"] | null): void =>
    {
        kind = next;
        on = next !== null;
        [shown, asking, level, resting] = [0, 0, 0, 0];
        peak = { at: 0, pressure: 0, passed: false };
        reached = new Map();
    };

    const watchGround = ({ landed, height, climb }: TripReadings, time: number): void =>
    {
        if (landed)
        {
            if (aloft) {word = { text: "Touchdown", at: time };}
            [grounded, aloft] = [true, false];
        }
        else if (height > hopHeight)
        {
            if (grounded && climb > 0 && height < hopLimit) {word = { text: "Liftoff", at: time };}
            [grounded, aloft] = [false, true];
        }
    };

    const follow = (readings: TripReadings, dt: number): void =>
    {
        const wanted = heading(readings);
        asking = wanted && (wanted !== kind || !on) ? asking + dt : 0;
        if (asking >= startTime) {start(wanted);}
        if (!on || !readings.way) {return;}
        const { height, climb, speed, landed, way } = readings;
        const gain = kind === "climb" ? climb : -climb;
        level = gain > Math.max(levelShare * speed, leastClimb) ? 0 : level + dt;
        resting = (kind === "climb" ? height >= way.space : landed) ? resting + dt : 0;
        if (resting > restTime || resting === 0 && level > stallTime) {on = false;}
    };

    const stepsOf = ({ height, pressure }: TripReadings, way: Way, time: number): TripStep[] =>
    {
        const climbing = kind === "climb";
        if (pressure > peak.pressure) {peak = { at: height, pressure, passed: false };}
        else if (pressure < peak.pressure * pastPeak && (climbing ? height > expectedPeak : height < expectedPeak)) {peak.passed = true;}
        const step = (name: TripStep["name"], at: number, done = climbing ? height >= at : height <= at): TripStep =>
        {
            if (!done) {reached.delete(name);}
            // What lay behind the ship when the trip began was not reached during it.
            else if (!reached.has(name)) {reached.set(name, shown === 0 ? -Infinity : time);}
            return { name, at, reached: done, age: time - (reached.get(name) ?? -Infinity) };
        };
        const steps: TripStep[] = [];
        if (way.air !== null)
        {
            if (!climbing) {steps.push(step("Approach", approachHeight));}
            if (way.clouds !== null) {steps.push(step("Clouds", way.clouds));}
            steps.push(step("Max-Q", peak.passed ? peak.at : expectedPeak, peak.passed), step("Edge of the air", way.air));
        }
        if (climbing || way.air === null) {steps.push(step("Space", way.space));}
        return steps.sort((a, b) => a.at - b.at);
    };

    return (readings, time) =>
    {
        const dt = Math.max(0, Math.min(1, time - last));
        last = time;
        if (readings.body !== body) {start(null);}
        body = readings.body;
        watchGround(readings, time);
        follow(readings, dt);
        const steps = kind && readings.way && stepsOf(readings, readings.way, time);
        shown = Math.max(0, Math.min(1, shown + (on ? dt : -dt) / fadeTime));
        if (word && (time < word.at || time > word.at + wordTime)) {word = null;}
        return {
            trip: kind && steps && readings.way && shown > 0 ? { kind, shown, height: readings.height, way: readings.way, steps } : null,
            word: word && { text: word.text, age: time - word.at },
        };
    };
}
