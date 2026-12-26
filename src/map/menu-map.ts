import { horizonShare } from "../readings.ts";
import type { SiteKind } from "../settlements/sites.ts";
import type { SurfaceKind } from "../terrain.ts";

// What the map in the pause menu decides, as plain functions: when it is there, how far it reaches
// and in which steps, how long its scale is, which settlements are named and where their names go,
// and how the wheel steps through it. No page and no three.js, so it runs in Node.

/** The reaches to step through, in metres, up to the body's most. */
const reaches = [10_000, 20_000, 50_000, 100_000, 200_000] as const;
/** The most a map reaches, in metres and in radii of the body; further out a flat one misleads. */
const most = { metres: 300_000, radii: 0.5 } as const;
/** A step this near to the body's most, as a share of it, is left out. */
const nearMost = 0.8;
/** How far the map reaches when it opens, in metres. */
const opening = 50_000;

/** Whether there is a map at a height above the ground, in radii of the body: over ground, and as long as the heading on the HUD hasn't faded out. */
export function menuMapShows(kind: SurfaceKind, heightInRadii: number): boolean
{
    return kind !== "gas" && horizonShare(heightInRadii) > 0;
}

/** How far the map can reach on a body with a radius, nearest first, in metres. */
export function menuReaches(radius: number): number[]
{
    const last = Math.min(most.metres, most.radii * radius);
    return [...reaches.filter(reach => reach < nearMost * last), last];
}

/** Which of the reaches the map opens at. */
export function openingStep(steps: readonly number[]): number
{
    return Math.max(0, steps.filter(reach => reach <= opening).length - 1);
}

/** The longest round length that is at most a third of a reach, for the map's scale, in metres. */
export function scaleLength(reach: number): number
{
    const decade = 10 ** Math.floor(Math.log10(reach / 3));
    return decade * ([5, 2].find(times => times * decade <= reach / 3) ?? 1);
}

/** Turning the wheel by this much is a step, in CSS pixels, and the next one comes at the earliest after this many milliseconds, so that a flick doesn't run through all of them. */
const wheel = { step: 40, rest: 220, pause: 300 } as const;

/** Reads the wheel: call the result with how far it turned, in CSS pixels, and the time in milliseconds. It gives 1 for a step further out, -1 for one closer in, else 0. */
export function makeWheelSteps(): (turned: number, now: number) => number
{
    let sum = 0;
    let turnedAt = -Infinity;
    let steppedAt = -Infinity;
    return (turned, now) =>
    {
        if (now - turnedAt > wheel.pause || Math.sign(turned) !== Math.sign(sum)) {sum = 0;}
        turnedAt = now;
        if (now - steppedAt < wheel.rest) {return 0;}
        sum += turned;
        if (Math.abs(sum) < wheel.step) {return 0;}
        steppedAt = now;
        const step = Math.sign(sum);
        sum = 0;
        return step;
    };
}

/** A settlement on the map, right and down from its middle, with the size of its name. */
export interface NamedMark {
    id: number;
    kind: SiteKind;
    delivered: boolean;
    x: number;
    y: number;
    /** Half the width and half the height of its name, and how far its mark reaches from its middle. */
    half: number;
    high: number;
    mark: number;
}

/** Bigger kinds are named first. */
const rank: Record<SiteKind, number> = { city: 0, town: 1, outpost: 2, plant: 3, mine: 3, geothermal: 3, hamlet: 4, farm: 5 };
/** The room beside a name, more for the small places so that they don't crowd the map, and round the ship in the middle. */
const nameRoom = { big: 3, small: 9 } as const;
/** The gap between a mark and its name. */
const nameGap = 3;
const shipRoom = 13;

/** Whether a place's name comes before those of the small ones. */
const matters = ({ kind, delivered }: NamedMark): boolean => delivered || rank[kind] < rank.outpost;

/** Middle and half sizes of something no name may cover. */
export type Box = readonly [x: number, y: number, wide: number, high: number];

/** Where the names go that fit on a round map without touching each other, the ship, a mark or what else is `kept` clear: places delivered to first, then the bigger kinds, then the nearest. Each goes over its mark, under it or beside it; the names that matter may cover small places' marks. */
export function placeNames(marks: readonly NamedMark[], radius: number, kept: readonly Box[] = []): Map<number, { x: number; y: number }>
{
    const taken: Box[] = [[0, 0, shipRoom, shipRoom], ...kept];
    const keepMarks = (some: readonly NamedMark[]): void => { taken.push(...some.map(({ x, y, mark }): Box => [x, y, mark, mark])); };
    const free = ([x, y, wide, high]: Box): boolean => Math.hypot(Math.abs(x) + wide, Math.abs(y) + high) < radius
        && taken.every(([ox, oy, otherWide, otherHigh]) => Math.abs(x - ox) >= wide + otherWide || Math.abs(y - oy) >= high + otherHigh);
    const places = new Map<number, { x: number; y: number }>();
    const order = [...marks].sort((a, b) => Number(b.delivered) - Number(a.delivered) || rank[a.kind] - rank[b.kind] || Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
    const name = ({ id, x, y, half, high, mark }: NamedMark, room: number): void =>
    {
        // The place the ship is at has its name clear of the ship.
        const [fromX, fromY] = Math.max(Math.abs(x), Math.abs(y)) < shipRoom ? [shipRoom + Math.abs(x), shipRoom + Math.abs(y)] : [mark, mark];
        const [aside, over] = [fromX + nameGap + room + half, fromY + nameGap + high];
        const spot = ([[0, -over], [0, over], [aside, 0], [-aside, 0]] as const).map(([dx, dy]): Box => [x + dx, y + dy, half + room, high]).find(free);
        if (!spot) {return;}
        taken.push(spot);
        places.set(id, { x: spot[0], y: spot[1] });
    };
    const big = order.filter(mark => matters(mark));
    const small = order.filter(mark => !matters(mark));
    keepMarks(big);
    for (const mark of big) {name(mark, nameRoom.big);}
    keepMarks(small);
    for (const mark of small) {name(mark, nameRoom.small);}
    return places;
}
