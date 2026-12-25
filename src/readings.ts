// What the HUD's instruments read, as plain numbers and text: attitude against the ground, tape
// scales and units. Nothing here touches three.js or the page, so it runs in Node.

/** A direction or position with three components. */
export interface Vec {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

/** How something is turned against the ground below it, in radians. */
export interface Attitude {
    /** The nose above the horizontal. */
    pitch: number;
    /** The right wing below the horizontal, up to half a turn either way. */
    bank: number;
    /** The nose's bearing clockwise from north, from 0 to a full turn. */
    heading: number;
}

function dot(a: Vec, b: Vec): number
{
    return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec, b: Vec): Vec
{
    return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

/** The attitude of something with the given unit axes, where `up` is straight up from the ground and `north` the planet's spin axis. */
export function attitude(forward: Vec, right: Vec, top: Vec, up: Vec, north: Vec): Attitude
{
    const east = cross(north, up);
    const heading = Math.atan2(dot(forward, east), dot(forward, cross(up, east)));
    return {
        pitch: Math.asin(Math.max(-1, Math.min(1, dot(forward, up)))),
        bank: Math.atan2(-dot(right, up), dot(top, up)),
        heading: (heading + 2 * Math.PI) % (2 * Math.PI),
    };
}

/** How fast something at a position closes in on a point, in m/s; negative when it moves away. */
export function closingSpeed(position: Vec, velocity: Vec, point: Vec): number
{
    const way = { x: point.x - position.x, y: point.y - position.y, z: point.z - position.z };
    const distance = Math.hypot(way.x, way.y, way.z);
    return distance > 0 ? dot(velocity, way) / distance : 0;
}

/** The height the horizon has lost its meaning at, in radii of the body below: space. */
export const spaceShare = 0.25;

/** How much the horizon still means something at a height in radii of the body below: 1 near the ground, 0 in space. */
export function horizonShare(heightInRadii: number): number
{
    return Math.max(0, Math.min(1, (spaceShare - heightInRadii) / 0.15));
}

/** The spacing of a tape's labels around a value: 1, 2 or 5 times a power of ten, and at least `least`, which must be one of those. */
export function tapeStep(value: number, least: number): number
{
    const rough = Math.abs(value) / 8;
    if (rough <= least) {return least;}
    const decade = 10 ** Math.floor(Math.log10(rough));
    const share = rough / decade;
    if (share > 5) {return decade * 10;}
    return decade * (share > 2 ? 5 : 2);
}

/** A value as text in a unit that keeps it short. */
export interface Reading {
    value: string;
    unit: string;
    /** How many of the base unit (m or m/s) one of the unit is. */
    size: number;
}

function reading(amount: number, unit: string): Reading
{
    const size = Math.abs(amount);
    if (size < 9999.5) {return { value: String(Math.round(amount) || 0), unit, size: 1 };}
    if (size < 99_950) {return { value: (amount / 1e3).toFixed(1), unit: `k${unit}`, size: 1e3 };}
    if (size < 999_500_000) {return { value: Math.round(amount / 1e3).toLocaleString("en"), unit: `k${unit}`, size: 1e3 };}
    return { value: (amount / 1e9).toFixed(2), unit: `M k${unit}`, size: 1e9 };
}

/** A distance in m, km or million km. */
export function distanceReading(metres: number): Reading
{
    return reading(metres, "m");
}

/** A speed in m/s, km/s or million km/s. */
export function speedReading(metresPerSecond: number): Reading
{
    return reading(metresPerSecond, "m/s");
}

/** A reading's value with a plus when it is above zero. */
export function signed({ value }: Reading): string
{
    return value === "0" || value.startsWith("-") ? value : `+${value}`;
}

/** A time as minutes and seconds, with hours once there are any. */
export function clockTime(seconds: number): string
{
    const whole = Math.round(seconds);
    const two = (n: number): string => String(n).padStart(2, "0");
    const minutes = Math.floor(whole / 60);
    if (minutes < 60) {return `${String(minutes)}:${two(whole % 60)}`;}
    return `${String(Math.floor(minutes / 60))}:${two(minutes % 60)}:${two(whole % 60)}`;
}

/** The scanner's ranges, in metres. */
const scales = [1000, 2000, 5000, 10_000, 25_000, 50_000, 100_000] as const;
/** A range is chosen when the contact lies within this share of it, and given up for a smaller one only within this lower share of that. */
const fit = 0.9;
const shrink = 0.7;

/** The scanner's range for the distance it should show, kept from the last frame where that still fits. */
export function scannerRange(current: number, distance: number): number
{
    const needed: number = scales.find(range => distance <= range * fit) ?? scales[scales.length - 1] ?? current;
    return needed > current || distance < needed * shrink ? needed : current;
}
