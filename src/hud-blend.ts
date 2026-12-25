import { radarShare } from "./hud-columns.ts";
import { centred, clamp, climbText, compassParts, drawBoost, inRows, leverZero, limitText, radarPlace, radarText, readBoost, readoutParts, sweptLever, throttleText, withMinus } from "./hud-dash.ts";
import type { HudFrame, HudPart } from "./hud-part.ts";
import type { HudPen } from "./looks.ts";
import { worded } from "./looks.ts";
import type { Reading } from "./readings.ts";
import { distanceReading, speedReading } from "./readings.ts";
import type { HudSize } from "./stillpine/hud-canvas.ts";

// The blend's own flight instruments: two round dials of lit segments with the figures inside, as
// in a car. The left one is the throttle, with the speed's share of the limit as a thin line inside
// it; the right one is the radar altimeter. The heading is a wide arc at the top.

/** The dials' distance from the middle and their radius, in HUD units. */
const dialAt = 500;
const radius = 92;
const [segments, segmentWidth] = [30, 14];
/** A dial starts at its lower left and goes three quarters round. */
const start = 0.75 * Math.PI;
const round = 1.5 * Math.PI;
/** The steps the hand and the thin line move in, too fine to see. */
const handSteps = 2000;
/** The first line under a dial, and the lines' spacing. */
const under = { y: 122, spacing: 21 };

/** Puts a part round one of the dials. */
function atDial(side: -1 | 1): typeof centred
{
    return { ...centred, origin: (size: HudSize) => [size.width / 2 + side * dialAt * (centred.scale?.(size) ?? 1), size.height / 2] };
}

/** What a dial shows this frame. */
interface DialView
{
    reading: Reading;
    /** The lit part, as shares of the dial; the hand is at its end. */
    from: number;
    to: number;
    /** How strongly the scale shows, from 0 without one to measure. */
    alpha: number;
    /** The thin line inside. */
    inner: number;
    /** The line in words under the figures. */
    text: string;
}

/** One of the dials. */
interface Dial
{
    name: string;
    side: -1 | 1;
    view: (frame: HudFrame) => DialView;
    /** What stands round it: heights by their place. */
    round: readonly (readonly [share: number, text: string])[];
}

function segmentArcs(path: CanvasRenderingContext2D, first: number, last: number): void
{
    for (let n = first; n < last; n++)
    {
        const [a, b] = [start + round * (n + 0.13) / segments, start + round * (n + 0.87) / segments];
        path.moveTo(radius * Math.cos(a), radius * Math.sin(a));
        path.arc(0, 0, radius, a, b);
    }
}

/** The dimmed segments with what stands round them, over a soft shade. */
function dialBackdrop({ name, side, view, round: marks }: Dial): HudPart
{
    return {
        name: `${name}Dial`,
        create: () =>
        {
            let alpha = 0;
            return {
                ...atDial(side),
                box: [-170, -170, 170, 170],
                read: frame =>
                {
                    alpha = view(frame).alpha;
                    return frame.mode === "full" ? String(alpha) : undefined;
                },
                draw: pen =>
                {
                    pen.shade(0, 0, 170, 0.5);
                    pen.line(path => { segmentArcs(path, 0, segments); }, "hudInk", segmentWidth, { alpha: 0.12 + 0.12 * alpha, cap: "butt" });
                    if (alpha === 0) {return;}
                    for (const [share, text] of marks)
                    {
                        const angle = start + round * share;
                        const across = Math.cos(angle);
                        pen.text(text, 110 * across, 110 * Math.sin(angle), 14, "hudInk", { alpha, align: across < -0.3 ? "right" : across > 0.3 ? "left" : "center" });
                    }
                },
            };
        },
    };
}

/** The figures' size, for as many signs as there are. */
function figureSize({ value }: Reading): number
{
    return value.length > 5 ? 36 : value.length > 4 ? 46 : 58;
}

/** The lit segments, the hand and the figures. */
function dialPart({ name, side, view: viewOf }: Dial): HudPart
{
    return {
        name,
        create: () =>
        {
            let view: DialView | undefined;
            let [first, last] = [0, 0];
            const drawLit = (pen: HudPen, { to, inner, alpha }: DialView): void =>
            {
                if (last > first)
                {
                    pen.light(path => { path.arc(0, 0, radius, start + round * first / segments, start + round * last / segments); }, segmentWidth, 0.7 * alpha);
                    // The dimmed segments under them have the dark edge.
                    pen.line(path => { segmentArcs(path, first, last); }, "hud", segmentWidth, { alpha, cap: "butt", edge: 0 });
                }
                if (inner > 0) {pen.line(path => { path.arc(0, 0, radius - 14, start, start + round * inner); }, "hudInk", 2.5);}
                const angle = start + round * to;
                pen.line(path =>
                {
                    path.moveTo((radius - 12) * Math.cos(angle), (radius - 12) * Math.sin(angle));
                    path.lineTo((radius + 13) * Math.cos(angle), (radius + 13) * Math.sin(angle));
                }, "hudInk", 3, { alpha });
            };
            return {
                ...atDial(side),
                box: [-146, -110, 146, 86],
                read: frame =>
                {
                    if (frame.mode !== "full") {return undefined;}
                    view = viewOf(frame);
                    const { reading, from, to, alpha, inner, text } = view;
                    first = Math.round(Math.min(from, to) * segments);
                    last = Math.round(Math.max(from, to) * segments);
                    return [reading.value, reading.unit, Math.round(to * handSteps), alpha, Math.round(inner * handSteps), text].join(" ");
                },
                draw: pen =>
                {
                    if (!view) {return;}
                    const { reading, alpha, text } = view;
                    if (alpha > 0)
                    {
                        drawLit(pen, view);
                        pen.text(text, 0, 74, 15, "hud", { alpha });
                    }
                    pen.digits(withMinus(reading.value), 0, -2, figureSize(reading), "hudInk", { glow: true });
                    pen.text(reading.unit, 0, 36, 17, "hudInk");
                },
            };
        },
    };
}

const speed: Dial = {
    name: "speed", side: -1, round: [],
    view: ({ flight, sweep }) => ({
        reading: speedReading(flight.speed), from: leverZero, to: sweptLever(flight.throttle, sweep), alpha: 1,
        inner: clamp(flight.speed / Math.max(flight.limit, 1), 0, 1), text: throttleText(flight),
    }),
};
const altitude: Dial = {
    name: "altitude", side: 1, round: [0, 200, 500, 1000].map(height => [radarPlace(height), String(height)] as const),
    view: ({ flight, sweep }) => ({
        reading: distanceReading(flight.altitude), from: 0, to: radarPlace(flight.height) * sweep, alpha: radarShare(flight.height),
        inner: 0, text: radarShare(flight.height) > 0 ? radarText(flight) : "",
    }),
};

/** The speed limit, the flight's state and the boost under the left dial. */
const statePart: HudPart = {
    name: "state",
    create: () =>
    {
        let lines: string[] = [];
        let boost: ReturnType<typeof readBoost> = null;
        return {
            ...atDial(-1),
            box: [-130, under.y - 11, 130, under.y + 4 * under.spacing + 11],
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                lines = [limitText(flight), ...inRows(flight.states, 2).map(row => row.join(" · "))];
                boost = readBoost(flight);
                return JSON.stringify([lines, boost]);
            },
            draw: pen =>
            {
                lines.forEach((line, i) => { pen.text(line, 0, under.y + i * under.spacing, i === 0 ? 14 : 16, "hudInk"); });
                if (boost) {drawBoost(pen, boost, 62, under.y + lines.length * under.spacing);}
            },
        };
    },
};

/** The rate of climb and the body under the right dial. */
const climbPart: HudPart = {
    name: "climb",
    create: () =>
    {
        let [climb, body] = ["", ""];
        return {
            ...atDial(1),
            box: [-130, under.y - 11, 130, under.y + under.spacing + 12],
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                [climb, body] = [climbText(flight), flight.body];
                return `${climb}|${body}`;
            },
            draw: pen =>
            {
                pen.text(climb, 0, under.y, 15, "hudInk");
                pen.text(worded(pen.style(), body), 0, under.y + under.spacing, 16, "hudInk");
            },
        };
    },
};

const compass = compassParts({ origin: ({ width }) => [width / 2, 56], radius: 900, bold: true, figures: 30 });
const readouts = readoutParts(44);

/** The blend's own flight instruments, and what of them stays still behind. */
export const blendFlight = {
    backdrop: [dialBackdrop(speed), dialBackdrop(altitude), compass.still, readouts.still],
    parts: [compass.live, dialPart(speed), dialPart(altitude), statePart, climbPart, readouts.live],
} as const;
