import type { HudPart } from "./hud-part.ts";
import type { HudPen } from "./looks.ts";
import { worded } from "./looks.ts";
import type { HudSize } from "./stillpine/hud-canvas.ts";
import type { Trip, TripStep } from "./trip.ts";
import { heightShare, wordTime } from "./trip.ts";

// The arc of a climb to space or a landing, under the heading: the ground as a ruled curve, the edge
// of the air as a dashed one, solid once the ship is above it, and the way between them with its
// steps and a dot at the ship's height. A climb runs from left to right, a landing is its mirror and
// comes down on the right. And the word at liftoff and touchdown, over the middle. src/trip.ts says
// when there is a trip and what it has reached. How heavy its lines are is the look's (src/looks.ts).

/** Where the ground's curve is in a window, from its top, in HUD units. */
export type ArcPlace = (size: HudSize) => number;
/** The usual place, under a heading at the top of the window. */
export const arcAtTop: ArcPlace = () => 212;
/** The lowest the arc reaches below its ground. */
export const arcDepth = 22;
/** Half the ground's width, the share of it the way takes, and how high the way climbs. */
const half = 200;
const inner = half * 0.94;
const high = 82;
/** How far above its ground the arc can draw. */
export const arcHeight = high + 30;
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
        return { name, share: shares[i] ?? 0, reached: done, current: i === current, pulse: Math.round(pulse * fadeSteps) / fadeSteps, above };
    };
    // Where even that leaves no room for Max-Q, just over the approach, it goes without a mark.
    const crowded = (i: number): boolean => steps[i]?.name === "Max-Q" && steps.some(({ name }, j) => name === "Approach" && !room(j, i));
    return steps.map(mark).filter((_, i) => !crowded(i));
}

/** The arc of the trip the ship is on. */
export const tripPart = (ground: ArcPlace): HudPart => ({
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
            const { bold, trail } = pen.style().trip;
            const ruled = (path: CanvasRenderingContext2D): void =>
            {
                for (let i = -20; i <= 20; i++)
                {
                    const [x, y] = [i * 10, bend(i * 10)];
                    path.moveTo(x, y);
                    path.lineTo(x, y + (i % 5 === 0 ? 9 : 4));
                }
            };
            // The marks of a heavy ground stay finer than its line.
            if (bold > 1) {pen.line(ruled, "hudInk", 1.6, { alpha: alpha * 0.8, cap: "butt" });}
            pen.line(path =>
            {
                curve(path, 0, false);
                if (bold === 1) {ruled(path);}
            }, "hudInk", 1.4 * bold, { alpha });
            if (air !== null)
            {
                const lift = rise(air);
                pen.line(path => { curve(path, lift, !out); }, "hud", 1.5 * bold, { alpha: alpha * (out ? 1 : 0.6), glow: out ? 0.6 : 0, cap: "butt" });
            }
            pen.line(path => { along(path, 0, 1); }, "hudInk", 1.3, { alpha: alpha * 0.6 });
            // The way behind the ship, brighter towards it.
            const [from, to] = side > 0 ? [0, now] : [1, now];
            if (Math.abs(to - from) < 0.005) {return;}
            pen.light(path => { along(path, Math.min(from, to), Math.max(from, to)); }, trail, alpha * 0.6);
            for (let i = 0; i < trailParts; i++)
            {
                const ends = [from + (to - from) * i / trailParts, from + (to - from) * (i + 1) / trailParts] as const;
                pen.line(path => { along(path, Math.min(...ends), Math.max(...ends)); }, "hud", trail, { cap: "butt", alpha: alpha * (0.35 + 0.65 * (i + 1) / trailParts) });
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
                pen.line(ring(4.5), reached ? "hud" : "hudInk", 1.7, { alpha: alpha * (reached ? 1 : 0.8) });
            }
            if (pulse > 0) {pen.line(ring(6 + pulseReach * (1 - pulse)), "hud", 2, { alpha: alpha * pulse });}
            const end = share === 1;
            const outwards = above ? -side : side;
            const [across, down] = end ? [14, 0] : above ? [12, -14] : [9, 15];
            const look = pen.style();
            const align = outwards > 0 ? "left" : "right";
            if (current && look.plates) {pen.plate(worded(look, name), x + outwards * across, y + down, labelSize, "hud", { align, alpha });}
            else {pen.text(worded(look, name), x + outwards * across, y + down, labelSize, current ? look.trip.current : "hudInk", { align, alpha: alpha * (reached ? 1 : 0.72), glow: current });}
        };

        return {
            origin: size => [size.width / 2, ground(size)],
            box: [-292, -arcHeight, 292, arcDepth],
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
                const { dot } = pen.style().trip;
                const round = (path: CanvasRenderingContext2D): void =>
                {
                    path.moveTo(x + dot, y);
                    path.arc(x, y, dot, 0, 2 * Math.PI);
                };
                pen.light(round, 1.4, 1.5 * alpha);
                pen.fill(round, "hudBright", alpha);
            },
        };
    },
});

/** The soft shade behind the arc, for looks with a backdrop. */
export const tripShade = (ground: ArcPlace): HudPart => ({
    name: "tripShade",
    create: () =>
    {
        let alpha = 0;
        return {
            origin: size => [size.width / 2, ground(size)],
            box: [-270, -128, 270, 56],
            read: ({ mode, trip: { trip } }) =>
            {
                if (mode !== "full" || !trip) {return undefined;}
                alpha = Math.ceil(trip.shown * fadeSteps) / fadeSteps;
                return String(alpha);
            },
            draw: pen => { pen.shade(0, -36, 270, 0.4 * alpha, 0.34); },
        };
    },
});

/** "Liftoff" and "Touchdown", between two scales that slide with the ship; also in the minimal HUD. */
export const tripWordPart: HudPart = {
    name: "tripWord",
    create: () =>
    {
        let text = "";
        let alpha = 0;
        let slide = 0;
        return {
            origin: ({ width, height }) => [width / 2, height / 2 - 110],
            box: [-212, -34, 212, 34],
            read: ({ mode, calm, trip: { word } }) =>
            {
                if (mode === "off" || !word) {return undefined;}
                text = word.text;
                alpha = Math.round(Math.max(0, Math.min(1, word.age / 0.15, (wordTime - word.age) / 0.6)) * fadeSteps) / fadeSteps;
                slide = calm ? 0 : Math.round((word.text === "Liftoff" ? 1 : -1) * (word.age * 9 % 8) / finest) * finest;
                return `${text} ${String(alpha)} ${slide.toFixed(1)}`;
            },
            draw: pen =>
            {
                const look = pen.style();
                const { word: size } = look.trip;
                const word = worded(look, text);
                if (look.plates) {pen.plate(word, 0, 0, size, "hud", { alpha });}
                else {pen.text(word, 0, 0, size, "hudBright", { alpha, strong: true, glow: true });}
                const edge = pen.measure(word, size, true) / 2 + (look.plates ? 34 : 26);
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
                }, "hudInk", look.plates ? 2.6 : 1.7, { alpha, cap: "butt" });
            },
        };
    },
};
