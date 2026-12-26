import { radarShare } from "./hud-columns.ts";
import { centred, centredScale, climbText, compassDepth, compassParts, drawBoost, inRows, keptPaths, leverZero, limitText, markText, radarMarks, radarPlace, radarText, readBoost, readoutParts, stillPart, sweptLever, throttleText, withMinus } from "./hud-dash.ts";
import type { FlightReadings } from "./hud-flight.ts";
import type { HudDrawing, HudFrame, HudPart } from "./hud-part.ts";
import type { GaugeView } from "./hud-status.ts";
import { drawWarning, gaugeText, readGauges } from "./hud-status.ts";
import { sideBox } from "./hud-tapes.ts";
import type { ArcPlace } from "./hud-trip.ts";
import { arcHeight } from "./hud-trip.ts";
import type { HudPen } from "./looks.ts";
import { worded } from "./looks.ts";
import type { Reading } from "./readings.ts";
import { distanceReading, speedReading, tapeStep } from "./readings.ts";

// The hologram's own instruments: a visor of light round the middle. Speed and altitude run along
// its left and right arcs, the throttle and the radar altimeter are bands inside them, the heading
// closes it at the top and the ship's shields, hull and heat at the bottom.

const degree = Math.PI / 180;
/** The visor's radius and that of the bands inside it, in HUD units. */
const radius = 392;
const bandRadius = 379;
/** How far a tape's arc reaches up and down, and the angle between two of its labels. */
const tapeReach = 23.5 * degree;
const labelSpacing = 7.6 * degree;
/** A band's reach up and down, its width and its segments. */
const band = { reach: 23 * degree, width: 8, segments: 46 };
/** The steps the marks move in from one label to the next, about a quarter of a HUD unit each, too fine to see. */
const labelSteps = 208;
/** The angles up from the middle the marks and the labels leave free for the value. */
const markGap = 4.2 * degree;
const labelGap = 6 * degree;

type Side = -1 | 1;

/** What one side of the visor shows. */
interface VisorSide
{
    name: string;
    label: string;
    side: Side;
    value: (flight: FlightReadings) => number;
    reading: (value: number) => Reading;
    /** The finest spacing of its labels. */
    least: number;
    /** The lowest value it has marks for. */
    from: number;
    /** What the band inside it is lit between, as shares of its length, and how strongly it shows. */
    lit: (frame: HudFrame) => { from: number; to: number; alpha: number };
    /** What stands beside the band: heights by their place on it. */
    beside: readonly (readonly [share: number, text: string])[];
}

const middleOf = (side: Side): number => side > 0 ? 0 : Math.PI;
/** A place at an angle up from the side's middle. */
const spot = (side: Side, angle: number, r: number): [x: number, y: number] => [side * r * Math.cos(angle), -r * Math.sin(angle)];

/** Adds a stretch of the band between two places from 0 to 1. */
function bandArc(path: CanvasPath, side: Side, from: number, to: number): void
{
    const at = (share: number): number => middleOf(side) - side * (2 * share - 1) * band.reach;
    path.moveTo(bandRadius * Math.cos(at(from)), bandRadius * Math.sin(at(from)));
    path.arc(0, 0, bandRadius, at(from), at(to), side > 0);
}

function bandPieces(path: CanvasPath, side: Side, first: number, last: number): void
{
    for (let n = first; n < last; n++) {bandArc(path, side, (n + 0.2) / band.segments, (n + 0.8) / band.segments);}
}

/** What of a side never moves: the arc, its pointer and name, the dimmed band and the shade behind. */
function sideBackdrop({ name, label, side, lit, beside }: VisorSide): HudPart
{
    return {
        name: `${name}Arc`,
        create: () =>
        {
            let alpha = 0;
            return {
                ...centred,
                box: sideBox(side, 280, 642, -200, 200),
                read: frame =>
                {
                    alpha = lit(frame).alpha;
                    return frame.mode === "full" ? String(alpha) : undefined;
                },
                draw: pen =>
                {
                    pen.shade(side * 460, 0, 180, 0.26, 1.1);
                    pen.line(path => { path.arc(0, 0, radius, middleOf(side) - tapeReach - 0.02, middleOf(side) + tapeReach + 0.02); }, "hud", 1.6, { glow: 1 });
                    pen.fill(path =>
                    {
                        path.moveTo(side * (radius + 2), 0);
                        path.lineTo(side * (radius + 13), -8);
                        path.lineTo(side * (radius + 13), 8);
                        path.closePath();
                    }, "hud");
                    const [x, y] = spot(side, 26.5 * degree, radius + 4);
                    pen.text(label, x, y - 2, 15, "hud", { align: side < 0 ? "right" : "left" });
                    if (alpha === 0) {return;}
                    pen.line(path => { bandPieces(path, side, 0, band.segments); }, "hud", band.width, { alpha: 0.2 * alpha, cap: "butt" });
                    for (const [share, text] of beside) {pen.text(text, ...spot(side, (2 * share - 1) * band.reach, 366), 14, "hudInk", { align: "right", alpha });}
                },
            };
        },
    };
}

/** The scale running past the pointer, its value in large figures, and the lit part of the band. */
function sidePart({ name, side, value: valueOf, reading: readingOf, least, from, lit: litOf }: VisorSide): HudPart
{
    return {
        name,
        create: () =>
        {
            let value = 0;
            let reading = readingOf(0);
            let [first, last, alpha] = [0, 0, 0];
            /** The lit part of the band, made anew only when another segment lights up or goes out. */
            let lit: { light: Path2D; pieces: Path2D } | undefined;
            const align = side < 0 ? "right" : "left";
            /** Adds the marks for a value some steps past a label, from the mark `lowest` places after that label on. */
            const addMarks = (path: Path2D, step: number, lowest: number): void =>
            {
                const past = step / labelSteps;
                const reach = tapeReach / labelSpacing;
                for (let mark = Math.max(lowest, Math.ceil((past - reach) * 5)); mark <= (past + reach) * 5; mark++)
                {
                    const angle = (mark / 5 - past) * labelSpacing;
                    if (Math.abs(angle) < markGap) {continue;}
                    const [x, y] = spot(side, angle, 1);
                    const outer = radius + (mark % 5 === 0 ? 13 : 6);
                    path.moveTo(x * radius, y * radius);
                    path.lineTo(x * outer, y * outer);
                }
            };
            const marks = keptPaths((path, step) => { addMarks(path, step, -Infinity); });
            /** Near the lowest value the marks end early, which is not worth keeping. */
            const shortMarks = (step: number, lowest: number): Path2D =>
            {
                const path = new Path2D();
                addMarks(path, step, lowest);
                return path;
            };

            const drawScale = (pen: HudPen): void =>
            {
                const step = tapeStep(value, least);
                const moved = Math.round(value / step * labelSteps);
                const below = Math.floor(moved / labelSteps);
                const past = moved - below * labelSteps;
                const lowest = from / step;
                const whole = lowest <= moved / labelSteps - tapeReach / labelSpacing;
                pen.line(whole ? marks(past) : shortMarks(past, Math.ceil((lowest - below) * 5)), "hud", 1.4, { alpha: 0.9, cap: "butt" });
                const reach = Math.floor(tapeReach / labelSpacing) + 1;
                for (let label = Math.max(below - reach, Math.ceil(lowest)); label <= below + reach; label++)
                {
                    const angle = (label - moved / labelSteps) * labelSpacing;
                    if (Math.abs(angle) < labelGap || Math.abs(angle) > 22.5 * degree) {continue;}
                    pen.text(markText(label * step / reading.size), ...spot(side, angle, radius + 19), 14, "hudInk", { align, kept: true });
                }
            };

            return {
                ...centred,
                box: sideBox(side, side < 0 ? 334 : 320, 600, -170, 170),
                read: frame =>
                {
                    if (frame.mode !== "full") {return undefined;}
                    value = valueOf(frame.flight);
                    reading = readingOf(value);
                    const { from: start, to: end, alpha: strength } = litOf(frame);
                    const [a, b] = [Math.round(start * band.segments), Math.round(end * band.segments)];
                    if (Math.min(a, b) !== first || Math.max(a, b) !== last) {lit = undefined;}
                    [first, last, alpha] = [Math.min(a, b), Math.max(a, b), strength];
                    const step = tapeStep(value, least);
                    return [reading.value, reading.unit, step, Math.round(value / step * labelSteps), first, last, alpha].join(" ");
                },
                draw: pen =>
                {
                    drawScale(pen);
                    pen.digits(withMinus(reading.value), side * (radius + 22), 0, reading.value.length > 5 ? 36 : 46, "hudInk", { align, glow: true });
                    pen.text(reading.unit, side * (radius + 24), 32, 15, "hud", { align, kept: true });
                    if (last === first || alpha === 0) {return;}
                    if (!lit)
                    {
                        lit = { light: new Path2D(), pieces: new Path2D() };
                        bandArc(lit.light, side, first / band.segments, last / band.segments);
                        bandPieces(lit.pieces, side, first, last);
                    }
                    pen.light(lit.light, band.width, 0.7 * alpha);
                    // The dimmed band under it has the dark edge.
                    pen.line(lit.pieces, "hud", band.width, { alpha, cap: "butt", edge: 0 });
                },
            };
        },
    };
}

const speed: VisorSide = {
    name: "speed", label: "SPD", side: -1, value: flight => flight.speed, reading: speedReading, least: 10, from: 0,
    lit: ({ flight, sweep }) => ({ from: leverZero, to: sweptLever(flight.throttle, sweep), alpha: 1 }),
    beside: [],
};
const altitude: VisorSide = {
    name: "altitude", label: "ALT", side: 1, value: flight => flight.altitude, reading: distanceReading, least: 20, from: -Infinity,
    lit: ({ flight, sweep }) => ({ from: 0, to: radarPlace(flight.height) * sweep, alpha: radarShare(flight.height) }),
    beside: radarMarks.map(mark => [radarPlace(mark), String(mark)] as const),
};

/** The visor's own ring, faint, ties its four arcs together. */
const ringPart = stillPart("visorRing", "full", {
    ...centred,
    box: [-radius - 4, -radius - 4, radius + 4, radius + 4],
    draw: pen =>
    {
        pen.line(path =>
        {
            for (const from of [27, 123, 207, 303])
            {
                path.moveTo(radius * Math.cos(from * degree), radius * Math.sin(from * degree));
                path.arc(0, 0, radius, from * degree, (from + 30) * degree);
            }
        }, "hud", 1, { alpha: 0.38 });
    },
});

/** The throttle in words, at the top of its band. */
const throttlePart: HudPart = {
    name: "throttle",
    create: () =>
    {
        let text = "";
        return {
            ...centred,
            box: [-332, -184, -236, -160],
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                text = throttleText(flight);
                return text;
            },
            draw: pen => { pen.text(text, -326, -172, 15, "hudInk", { align: "left" }); },
        };
    },
};

/** Where the lines under the arcs begin, and their spacing. */
const under = { x: 372, y: 182, spacing: 21 };

/** The top and the bottom of the box of lines under an arc, counted from 0, `last` not included; those of the next lines begin below it. */
const rowsBox = (side: Side, first: number, last: number, wide = 228): HudDrawing["box"] => sideBox(side, under.x - 4, under.x + wide, under.y + first * under.spacing - 9.5, under.y + last * under.spacing - 12);

/** The speed limit under the left arc, which changes with every climb, apart from the flight's state. */
const limitPart: HudPart = {
    name: "limit",
    create: () =>
    {
        let text = "";
        return {
            ...centred,
            box: rowsBox(-1, 0, 1),
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                text = limitText(flight);
                return text;
            },
            draw: pen => { pen.text(text, -under.x, under.y, 14, "hudInk", { align: "right" }); },
        };
    },
};

/** The flight's state and the boost under the limit. */
const statePart: HudPart = {
    name: "state",
    create: () =>
    {
        let lines: string[] = [];
        let boost: ReturnType<typeof readBoost> = null;
        return {
            ...centred,
            // Only as high as its lines now, so that it seldom reaches the scanner, which changes all the time.
            get box() { return rowsBox(-1, 1, 1 + lines.length + (boost ? 1 : 0)); },
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                lines = inRows(flight.states, 2).map(row => row.join(" · "));
                boost = readBoost(flight);
                return JSON.stringify([lines, boost]);
            },
            draw: pen =>
            {
                lines.forEach((line, i) => { pen.text(line, -under.x, under.y + (i + 1) * under.spacing, 15, "hudInk", { align: "right" }); });
                if (boost) {drawBoost(pen, boost, -under.x, under.y + (lines.length + 1) * under.spacing);}
            },
        };
    },
};

/** How many lines the climb has: the height above the ground only near it. */
const climbLines = ({ height }: FlightReadings): number => radarShare(height) > 0 ? 2 : 1;

/** The height above the ground and the rate of climb under the right arc. */
const climbPart: HudPart = {
    name: "climb",
    create: () =>
    {
        let lines: string[] = [];
        return {
            ...centred,
            get box() { return rowsBox(1, 0, lines.length); },
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                lines = [...climbLines(flight) > 1 ? [radarText(flight)] : [], climbText(flight)];
                return lines.join("|");
            },
            draw: pen => { lines.forEach((line, i) => { pen.text(line, under.x, under.y + i * under.spacing, 15, "hudInk", { align: "left" }); }); },
        };
    },
};

/** The body under those, which hardly ever changes. */
const bodyPart: HudPart = {
    name: "body",
    create: () =>
    {
        let body = "";
        let row = 0;
        return {
            ...centred,
            // Only as wide as the names, clear of the ground map.
            get box() { return rowsBox(1, row, row + 1, 70); },
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                [body, row] = [flight.body, climbLines(flight)];
                return `${body} ${String(row)}`;
            },
            draw: pen => { pen.text(worded(pen.style(), body), under.x, under.y + row * under.spacing, 15, "hudInk", { align: "left" }); },
        };
    },
};

/** The lower arc: where the middle gauge is, the angle between two, each one's length and segments. */
const lower = { middle: 90, apart: 23, wide: 20, segments: 20 };

function drawGauge(pen: HudPen, view: GaugeView, middle: number): void
{
    const { share, level, role, alpha } = view;
    const at = (n: number): number => (middle + lower.wide / 2 - lower.wide * n / lower.segments) * degree;
    const run = (first: number, last: number, strength: number): void =>
    {
        if (last <= first) {return;}
        pen.line(path =>
        {
            for (let n = first; n < last; n++)
            {
                const start = at(n + 0.15);
                path.moveTo(radius * Math.cos(start), radius * Math.sin(start));
                path.arc(0, 0, radius, start, at(n + 0.85), true);
            }
        }, role, 9, { alpha: strength * alpha, cap: "butt" });
    };
    const lit = Math.round(share * lower.segments);
    run(lit, lower.segments, 0.24);
    run(0, lit, 1);
    const [x, y] = [(radius + 27) * Math.cos(middle * degree), (radius + 27) * Math.sin(middle * degree)];
    const words = gaugeText(view);
    pen.text(words, x, y, 15, role, { alpha });
    drawWarning(pen, level, x + (middle < lower.middle ? 1 : -1) * (pen.measure(words, 15) / 2 + 16), y, alpha);
}

/** The ship's shields, hull and heat as the visor's lower arc, left to right. */
const statusPart: HudPart = {
    name: "status",
    create: () =>
    {
        const read = readGauges();
        let views: readonly GaugeView[] = [];
        return {
            ...centred,
            box: [-244, 318, 244, 434],
            read: frame =>
            {
                if (frame.mode === "off") {return undefined;}
                views = read(frame);
                return JSON.stringify(views);
            },
            draw: pen => { views.forEach((view, i) => { drawGauge(pen, view, lower.middle + (1 - i) * lower.apart); }); },
        };
    },
};

/** The soft shade under the lower arc. */
const statusShade: HudPart = {
    name: "statusShade",
    create: () => ({
        ...centred,
        box: [-270, 318, 270, 492],
        read: ({ mode }) => mode === "off" ? undefined : "",
        draw: pen => { pen.shade(0, 405, 270, 0.75, 0.32); },
    }),
};

const compass = compassParts({
    origin: size => [size.width / 2, size.height / 2 - radius * centredScale(size)],
    scale: centredScale,
    radius, bold: false, figures: 26,
});
/** The arc of a trip stays under the heading, which the visor holds nearer the middle than the other looks do in a high window. */
export const hologramArc: ArcPlace = size => size.height / 2 - (radius - compassDepth) * centredScale(size) + arcHeight + 2;
const readouts = readoutParts(38);

/** The hologram's own flight instruments, and what of them stays still behind. */
export const hologramFlight = {
    backdrop: [ringPart, sideBackdrop(speed), sideBackdrop(altitude), compass.still, readouts.still],
    parts: [compass.live, sidePart(speed), sidePart(altitude), throttlePart, limitPart, statePart, climbPart, bodyPart, readouts.live],
} as const;

/** The same for the ship's shields, hull and heat. */
export const hologramStatus = { backdrop: [statusShade], parts: [statusPart] } as const;
