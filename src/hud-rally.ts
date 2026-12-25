import { radarShare } from "./hud-columns.ts";
import { bearing, centred, clamp, climbText, drawBoost, headingLabel, inRows, leverShare, leverZero, limitText, radarPlace, readBoost, readHeading, readoutParts, sweptLever, withMinus } from "./hud-dash.ts";
import type { FlightReadings } from "./hud-flight.ts";
import type { HudFrame, HudPart } from "./hud-part.ts";
import { sideBox } from "./hud-tapes.ts";
import type { HudPen } from "./looks.ts";
import { worded } from "./looks.ts";
import type { Reading } from "./readings.ts";
import { distanceReading, speedReading } from "./readings.ts";

// The rally sign's own flight instruments: figures as large as a road sign's over two flat rulers,
// the throttle on the left and the radar altimeter on the right, and the flight's state on plates.

/** The instruments' inner ends, the rulers' width and their height below the middle, in HUD units. */
const inner = 330;
const ruler = { width: 220, y: 62 };
/** The room for a speed's unit, right of its figures. */
const unitRoom = 48;
/** The steps a ruler's bar moves in, in HUD units, too fine to see. */
const finest = 0.05;

/** A ruler with the figures over it. */
interface Sign
{
    name: string;
    label: string;
    side: -1 | 1;
    reading: (flight: FlightReadings) => Reading;
    /** What the bar covers, as shares of the ruler, and how strongly the ruler shows. */
    bar: (frame: HudFrame) => { from: number; to: number; alpha: number };
    marks: readonly (readonly [share: number, text: string])[];
}

/** Where a share of the ruler on a side is. */
const along = (side: -1 | 1, share: number): number => (side < 0 ? -inner - ruler.width : inner) + share * ruler.width;

/** The figures' size, for as many signs as there are. */
function figureSize({ value }: Reading): number
{
    return value.length > 5 ? 50 : value.length > 4 ? 66 : 84;
}

/** The ruler itself with its marks and name, over a soft shade. */
function rulerPart({ name, label, side, bar, marks }: Sign): HudPart
{
    return {
        name: `${name}Ruler`,
        create: () =>
        {
            let alpha = 0;
            return {
                ...centred,
                box: sideBox(side, 230, 650, -160, 180),
                read: frame =>
                {
                    alpha = bar(frame).alpha;
                    return frame.mode === "full" ? String(alpha) : undefined;
                },
                draw: pen =>
                {
                    pen.shade(side * (inner + ruler.width / 2), 10, 210, 0.45, 0.8);
                    if (alpha === 0) {return;}
                    pen.line(path =>
                    {
                        for (let n = 0; n <= 20; n++)
                        {
                            path.moveTo(along(side, n / 20), ruler.y);
                            path.lineTo(along(side, n / 20), ruler.y - (n % 5 === 0 ? 15 : 8));
                        }
                        path.moveTo(along(side, 0), ruler.y);
                        path.lineTo(along(side, 1), ruler.y);
                    }, "hudInk", 2, { alpha });
                    for (const [share, text] of marks) {pen.text(text, along(side, share), ruler.y + 15, 14, "hudInk", { alpha });}
                    pen.text(label, side * (inner + ruler.width + 10), ruler.y - 4, 14, "hudInk", { alpha, align: side < 0 ? "right" : "left" });
                },
            };
        },
    };
}

/** The large figures and the ruler's bar. */
function signPart({ name, side, reading: readingOf, bar }: Sign): HudPart
{
    return {
        name,
        create: () =>
        {
            let reading = speedReading(0);
            let [from, to, alpha] = [0, 0, 0];
            const place = (share: number): number => Math.round(along(side, share) / finest) * finest;
            const drawBar = (pen: HudPen): void =>
            {
                if (alpha === 0) {return;}
                pen.line(path =>
                {
                    path.moveTo(from, ruler.y - 3);
                    path.lineTo(to, ruler.y - 3);
                }, "hud", 8, { alpha });
                pen.line(path =>
                {
                    path.moveTo(to, ruler.y - 24);
                    path.lineTo(to, ruler.y + 3);
                }, "hud", 5, { alpha });
            };
            return {
                ...centred,
                box: sideBox(side, 324, 612, -56, 88),
                read: frame =>
                {
                    if (frame.mode !== "full") {return undefined;}
                    reading = readingOf(frame.flight);
                    const view = bar(frame);
                    [from, to, alpha] = [place(view.from), place(view.to), view.alpha];
                    return [reading.value, reading.unit, from.toFixed(2), to.toFixed(2), alpha].join(" ");
                },
                draw: pen =>
                {
                    drawBar(pen);
                    const value = withMinus(reading.value);
                    const [size, y] = [figureSize(reading), -18];
                    if (side < 0)
                    {
                        pen.digits(value, -inner - unitRoom, y, size, "hudInk", { align: "right" });
                        pen.text(reading.unit, -inner - unitRoom + 8, 6, 18, "hudInk", { align: "left" });
                        return;
                    }
                    const width = pen.digits(value, inner, y, size, "hudInk", { align: "left" });
                    pen.text(reading.unit, inner + width + 8, 6, 18, "hudInk", { align: "left" });
                },
            };
        },
    };
}

const speed: Sign = {
    name: "speed", label: "THR", side: -1, reading: flight => speedReading(flight.speed),
    bar: ({ flight, sweep }) => ({ from: leverZero, to: sweptLever(flight.throttle, sweep), alpha: 1 }),
    marks: [[leverZero, "0"], [leverShare(0.5), "50"], [1, "100"]],
};
const altitude: Sign = {
    name: "altitude", label: "RDR", side: 1, reading: flight => distanceReading(flight.altitude),
    bar: ({ flight, sweep }) => ({ from: 0, to: radarPlace(flight.height) * sweep, alpha: radarShare(flight.height) }),
    marks: [0, 200, 500, 1500].map(height => [radarPlace(height), String(height)] as const),
};

/** The first line under the rulers. */
const under = 104;
/** The plates: at most this many side by side, from this height down, a row's height and the gap between two. */
const plates = { perRow: 3, y: 134, spacing: 29, gap: 9, size: 15 };

/** The speed limit, the flight's state on plates and the boost under the left ruler. */
const statePart: HudPart = {
    name: "state",
    create: () =>
    {
        let limit = "";
        let rows: string[][] = [];
        let boost: ReturnType<typeof readBoost> = null;
        return {
            ...centred,
            box: sideBox(-1, inner - 4, 670, under - 9, plates.y + 2 * plates.spacing + 11),
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                limit = limitText(flight);
                rows = inRows(flight.states, plates.perRow);
                boost = readBoost(flight);
                return JSON.stringify([limit, rows, boost]);
            },
            draw: pen =>
            {
                pen.text(limit, -inner, under, 14, "hudInk", { align: "right" });
                rows.forEach((row, i) =>
                {
                    let right = -inner;
                    for (const state of [...row].reverse())
                    {
                        right -= pen.plate(state, right, plates.y + i * plates.spacing, plates.size, state === "COMBAT" ? "hud" : "hudInk", { align: "right" }) + plates.gap;
                    }
                });
                if (boost) {drawBoost(pen, boost, -inner, plates.y + rows.length * plates.spacing);}
            },
        };
    },
};

/** The rate of climb and the body under the right ruler. */
const climbPart: HudPart = {
    name: "climb",
    create: () =>
    {
        let [climb, body] = ["", ""];
        return {
            ...centred,
            box: sideBox(1, inner - 4, 670, under - 10, under + 11),
            read: ({ mode, flight }) =>
            {
                if (mode !== "full") {return undefined;}
                [climb, body] = [climbText(flight), flight.body];
                return `${climb}|${body}`;
            },
            draw: pen =>
            {
                pen.text(climb, inner, under, 15, "hudInk", { align: "left" });
                pen.text(worded(pen.style(), body), inner + 150, under, 15, "hudInk", { align: "left" });
            },
        };
    },
};

/** How far the heading's scale reaches to each side in degrees, and a degree's length. */
const heading = { reach: 30, perDegree: 7 };

/** The heading along a flat ruler, its figures on a plate. */
const headingPart: HudPart = {
    name: "heading",
    create: () =>
    {
        let at = 0;
        let alpha = 0;
        const { reach, perDegree } = heading;
        return {
            origin: ({ width }) => [width / 2, 53],
            box: [-reach * perDegree - 18, -36, reach * perDegree + 18, 46],
            read: frame =>
            {
                const next = readHeading(frame);
                if (next) {({ heading: at, alpha } = next);}
                return next?.text;
            },
            draw: pen =>
            {
                const first = Math.ceil((at - reach) / 5) * 5;
                pen.line(path =>
                {
                    for (let mark = first; mark <= at + reach; mark += 5)
                    {
                        path.moveTo((mark - at) * perDegree, 0);
                        path.lineTo((mark - at) * perDegree, mark % 10 === 0 ? -13 : -7);
                    }
                    path.moveTo(-reach * perDegree, 0);
                    path.lineTo(reach * perDegree, 0);
                }, "hudInk", 2, { alpha });
                for (let mark = Math.ceil(first / 10) * 10; mark <= at + reach; mark += 10)
                {
                    pen.text(headingLabel(mark), (mark - at) * perDegree, -25, 15, "hudInk", { alpha: alpha * clamp((reach - Math.abs(mark - at)) / 4, 0, 1), kept: true });
                }
                pen.plate(bearing(at), 0, 23, 24, "hud", { alpha });
            },
        };
    },
};

const readouts = readoutParts(48);

/** The rally sign's own flight instruments, and what of them stays still behind. */
export const rallyFlight = {
    backdrop: [rulerPart(speed), rulerPart(altitude), readouts.still],
    parts: [headingPart, signPart(speed), signPart(altitude), statePart, climbPart, readouts.live],
} as const;
