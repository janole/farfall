import type { HudPart } from "./hud-part.ts";
import type { HudPen } from "./looks.ts";
import type { Trip, TripStep } from "./trip.ts";
import { heightShare, wordTime } from "./trip.ts";

// The arc of a climb to space or a landing, under the heading: the ground as a ruled curve, the edge
// of the air as a dashed one, solid once the ship is above it, and the way between them with its
// steps and a dot at the ship's height. A climb runs from left to right, a landing is its mirror and
// comes down on the right. And the word at liftoff and touchdown, over the middle. src/trip.ts says
// when there is a trip and what it has reached.

/** Where the ground's curve is, from the top of the window, and the lowest the arc reaches below that. */
const ground = 212;
const depth = 22;
/** Half the ground's width, the share of it the way takes, and how high the way climbs. */
const half = 200;
const inner = half * 0.94;
const high = 82;
const labelSize = 14;
/** The room a step's name needs along the way before the next step, in HUD units. */
const labelRoom = 58;
/** The steps the arc moves and fades in, too fine to see. */
const finest = 0.1;
const fadeSteps = 20;
/** How long a ring runs out from a step just reached, in seconds, and how far. */
const pulseTime = 0.9;
const pulseReach = 20;
const trailParts = 12;

/** Where the arc ends, from the top of the window, for what has to stay below it. */
export const arcBottom = ground + depth;

const bend = (x: number): number => 9 * (x / half) ** 2;
/** A height above the ground's curve for a share of the way. */
const rise = (share: number): number => high * share ** 0.72;

/** A step as it is drawn. */
interface Mark {
    name: string;
    share: number;
    reached: boolean;
    /** The furthest step reached. */
    current: boolean;
    /** What is left of the ring running out from it, from 1 to 0. */
    pulse: number;
    /** Whether its name is above the way instead of in the hollow of its bend. */
    above: boolean;
}

function marksOf({ steps, way, kind }: Trip, calm: boolean): Mark[]
{
    const shares = steps.map(({ at }) => heightShare(at, way.space));
    const room = (from: number, to: number): boolean => ((shares[to] ?? Infinity) - (shares[from] ?? -Infinity)) * 2 * inner >= labelRoom;
    const reached = steps.map((step, i) => step.reached ? i : -1).filter(i => i >= 0);
    const current = kind === "climb" ? reached.at(-1) : reached[0];
    const mark = ({ name, reached: done, age }: TripStep, i: number): Mark =>
    {
        const pulse = calm || age > pulseTime ? 0 : 1 - age / pulseTime;
        const above = name === "Approach" || name === "Max-Q" && !(room(i, i + 1) && room(i - 1, i));
        return { name: name.toUpperCase(), share: shares[i] ?? 0, reached: done, current: i === current, pulse: Math.round(pulse * fadeSteps) / fadeSteps, above };
    };
    // Where even that leaves no room for Max-Q, just over the approach, it goes without a mark.
    const crowded = (i: number): boolean => steps[i]?.name === "Max-Q" && steps.some(({ name }, j) => name === "Approach" && !room(j, i));
    return steps.map(mark).filter((_, i) => !crowded(i));
}

/** The arc of the trip the ship is on. */
export const tripPart: HudPart = {
    name: "trip",
    create: () =>
    {
        let side = 1;
        let alpha = 0;
        /** The dot's and the air's share of the way. */
        let now = 0;
        let air: number | null = null;
        let out = false;
        let marks: Mark[] = [];
        const spot = (share: number): [x: number, y: number] =>
        {
            const x = side * inner * (2 * share - 1);
            return [x, bend(x) - rise(share)];
        };
        const along = (path: CanvasRenderingContext2D, from: number, to: number): void =>
        {
            const count = Math.max(2, Math.ceil((to - from) * 60));
            path.moveTo(...spot(from));
            for (let i = 1; i <= count; i++) {path.lineTo(...spot(from + (to - from) * i / count));}
        };
        const curve = (path: CanvasRenderingContext2D, lift: number, dashed: boolean): void =>
        {
            for (let x = -half; x <= half; x += 10)
            {
                if (x === -half || dashed && x % 20 === 0) {path.moveTo(x, bend(x) - lift);}
                else {path.lineTo(x, bend(x) - lift);}
            }
        };

        const drawWay = (pen: HudPen): void =>
        {
            pen.line(path =>
            {
                curve(path, 0, false);
                for (let i = -20; i <= 20; i++)
                {
                    const [x, y] = [i * 10, bend(i * 10)];
                    path.moveTo(x, y);
                    path.lineTo(x, y + (i % 5 === 0 ? 9 : 4));
                }
            }, "hud", 1.4, { alpha });
            if (air !== null)
            {
                const lift = rise(air);
                pen.line(path => { curve(path, lift, !out); }, "hud", 1.5, { alpha: alpha * (out ? 1 : 0.6) });
            }
            pen.line(path => { along(path, 0, 1); }, "hud", 1.3, { alpha: alpha * 0.6 });
            // The way behind the ship, brighter towards it.
            const [from, to] = side > 0 ? [0, now] : [1, now];
            if (Math.abs(to - from) < 0.005) {return;}
            for (let i = 0; i < trailParts; i++)
            {
                const ends = [from + (to - from) * i / trailParts, from + (to - from) * (i + 1) / trailParts] as const;
                pen.line(path => { along(path, Math.min(...ends), Math.max(...ends)); }, "hud", 3, { alpha: alpha * (0.35 + 0.65 * (i + 1) / trailParts) });
            }
        };

        const drawMark = (pen: HudPen, { name, share, reached, current, pulse, above }: Mark): void =>
        {
            const [x, y] = spot(share);
            const [dotX, dotY] = spot(now);
            const ring = (radius: number) => (path: CanvasRenderingContext2D): void =>
            {
                path.moveTo(x + radius, y);
                path.arc(x, y, radius, 0, 2 * Math.PI);
            };
            if (Math.hypot(dotX - x, dotY - y) >= 9)
            {
                pen.fill(ring(4.5), reached ? "hud" : "hudEdge", alpha);
                pen.line(ring(4.5), "hud", 1.7, { alpha: alpha * (reached ? 1 : 0.8) });
            }
            if (pulse > 0) {pen.line(ring(6 + pulseReach * (1 - pulse)), "hud", 2, { alpha: alpha * pulse });}
            const end = share === 1;
            const outwards = above ? -side : side;
            const [across, down] = end ? [14, 0] : above ? [12, -14] : [9, 15];
            pen.text(name, x + outwards * across, y + down, labelSize, current ? "hudBright" : "hud", { align: outwards > 0 ? "left" : "right", alpha: alpha * (reached ? 1 : 0.72) });
        };

        return {
            origin: ({ width }) => [width / 2, ground],
            box: [-292, -high - 30, 292, depth],
            read: ({ mode, calm, trip: { trip } }) =>
            {
                if (mode !== "full" || !trip) {return undefined;}
                side = trip.kind === "climb" ? 1 : -1;
                alpha = Math.ceil(trip.shown * fadeSteps) / fadeSteps;
                now = Math.round(heightShare(trip.height, trip.way.space) * 2 * inner / finest) * finest / (2 * inner);
                air = trip.way.air === null ? null : heightShare(trip.way.air, trip.way.space);
                out = trip.way.air !== null && trip.height >= trip.way.air;
                marks = marksOf(trip, calm);
                const states = marks.map(({ name, share, reached, pulse }) => `${name} ${(share * 2 * inner).toFixed(0)} ${String(reached)} ${String(pulse)}`);
                return `${trip.kind} ${String(alpha)} ${now.toFixed(5)} ${String(out)} ${states.join(" ")}`;
            },
            draw: pen =>
            {
                drawWay(pen);
                for (const mark of marks) {drawMark(pen, mark);}
                const [x, y] = spot(now);
                pen.fill(path =>
                {
                    path.moveTo(x + 6, y);
                    path.arc(x, y, 6, 0, 2 * Math.PI);
                }, "hudBright", alpha);
            },
        };
    },
};

/** "Liftoff" and "Touchdown", between two scales that slide with the ship; also in the minimal HUD. */
export const tripWordPart: HudPart = {
    name: "tripWord",
    create: () =>
    {
        const size = 26;
        let text = "";
        let alpha = 0;
        let slide = 0;
        return {
            origin: ({ width, height }) => [width / 2, height / 2 - 110],
            box: [-190, -24, 190, 24],
            read: ({ mode, calm, trip: { word } }) =>
            {
                if (mode === "off" || !word) {return undefined;}
                text = word.text.toUpperCase();
                alpha = Math.round(Math.max(0, Math.min(1, word.age / 0.15, (wordTime - word.age) / 0.6)) * fadeSteps) / fadeSteps;
                slide = calm ? 0 : Math.round((word.text === "Liftoff" ? 1 : -1) * (word.age * 9 % 8) / finest) * finest;
                return `${text} ${String(alpha)} ${slide.toFixed(1)}`;
            },
            draw: pen =>
            {
                pen.text(text, 0, 0, size, "hudBright", { alpha });
                const edge = pen.measure(text, size) / 2 + 26;
                pen.line(path =>
                {
                    for (const side of [-1, 1])
                    {
                        for (let i = -2; i <= 2; i++)
                        {
                            // Marks leave at one end and come in at the other.
                            const y = (i * 8 + slide + 60) % 40 - 20;
                            path.moveTo(side * edge, y);
                            path.lineTo(side * (edge + 7), y);
                        }
                        path.moveTo(side * (edge + 14), 0);
                        path.lineTo(side * (edge + 60), 0);
                    }
                }, "hud", 1.7, { alpha });
            },
        };
    },
};
