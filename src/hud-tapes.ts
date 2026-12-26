import type { FlightReadings } from "./hud-flight.ts";
import type { HudPart } from "./hud-part.ts";
import type { Reading } from "./readings.ts";
import { distanceReading, speedReading, tapeStep } from "./readings.ts";
import type { HudSize } from "./stillpine/hud-canvas.ts";

// The speed and altitude tapes: a line left and right of the middle with the scale moving past the
// value in its box.

/** How far a tape reaches up and down from the middle of the window. */
export const tapeReach = 140;
/** How far the tapes' lines are from the middle: at most, and at least; between them they stay this far from the window's edge. */
const [farthest, nearest, margin] = [400, 200, 180];
/** The distance between two labels. */
const spacing = 56;
const readoutWidth = 88;
/** The marks move in steps of this many HUD units, too fine to see. */
const finest = 0.05;

/** What a tape's marks say, kept since setting up a format takes longer than drawing its text. */
const [grouped, plain] = [new Intl.NumberFormat("en"), new Intl.NumberFormat("en", { useGrouping: false })];

/** Where the tape on a side has its line at mid height, in a window measured in HUD units; what belongs to a tape starts from here. */
export function tapeOrigin({ width, height }: HudSize, side: -1 | 1): readonly [x: number, y: number]
{
    return [width / 2 + side * Math.max(Math.min(farthest, width / 2 - margin), nearest), height / 2];
}

/** A box that reaches from `inner` to `outer` away from the middle of the window, on one side of it. */
export function sideBox(side: -1 | 1, inner: number, outer: number, top: number, bottom: number): readonly [number, number, number, number]
{
    return side < 0 ? [-outer, top, -inner, bottom] : [inner, top, outer, bottom];
}

/** What one tape shows. */
interface Tape {
    name: string;
    label: string;
    side: -1 | 1;
    value: (flight: FlightReadings) => number;
    reading: (value: number) => Reading;
    /** The finest spacing of its labels. */
    least: number;
    /** The lowest value it has marks for. */
    from: number;
}

function tapePart({ name, label, side, value: valueOf, reading: readingOf, least, from }: Tape): HudPart
{
    return {
        name,
        create: () =>
        {
            let value = 0;
            let reading = readingOf(0);
            const align = side < 0 ? "right" : "left";
            return {
                origin: size => tapeOrigin(size, side),
                box: sideBox(side, -4, 102, -tapeReach - 26, tapeReach + 10),
                read: ({ mode, flight }) =>
                {
                    if (mode !== "full") {return undefined;}
                    value = valueOf(flight);
                    reading = readingOf(value);
                    const step = tapeStep(value, least);
                    return `${reading.value} ${reading.unit} ${String(step)} ${String(Math.round(value / step * spacing / finest))}`;
                },
                draw: pen =>
                {
                    const step = tapeStep(value, least);
                    const minor = step / 5;
                    const span = tapeReach / spacing * step;
                    const first = Math.ceil(Math.max(value - span, from) / minor);
                    const last = Math.floor((value + span) / minor);
                    const place = (mark: number): number => (value - mark * minor) / step * spacing;
                    const gap = 19;
                    pen.line(path =>
                    {
                        path.moveTo(0, -tapeReach);
                        path.lineTo(0, tapeReach);
                        for (let mark = first; mark <= last; mark++)
                        {
                            const y = place(mark);
                            if (Math.abs(y) < gap) {continue;}
                            path.moveTo(0, y);
                            path.lineTo(side * (mark % 5 === 0 ? 12 : 6), y);
                        }
                        // The readout's box, its point on the line.
                        const box = side * 10;
                        path.moveTo(0, 0);
                        path.lineTo(box, -8);
                        path.lineTo(box, -15);
                        path.lineTo(box + side * readoutWidth, -15);
                        path.lineTo(box + side * readoutWidth, 15);
                        path.lineTo(box, 15);
                        path.lineTo(box, 8);
                        path.closePath();
                    }, "hud", 1.5);
                    for (let mark = Math.ceil(first / 5) * 5; mark <= last; mark += 5)
                    {
                        const y = place(mark);
                        if (Math.abs(y) < gap + 5) {continue;}
                        const figures = (reading.size > 1 ? grouped : plain).format(mark * minor / reading.size || 0);
                        pen.text(figures, side * 18, y, 13, "hud", { align });
                    }
                    pen.text(reading.value, side * (10 + readoutWidth / 2), 1, 19, "hud");
                    pen.text(`${label} ${reading.unit}`, 0, -(tapeReach + 16), 13, "hud", { align });
                },
            };
        },
    };
}

/** The ship's speed, on the left. */
export const speedPart = tapePart({ name: "speed", label: "SPD", side: -1, value: flight => flight.speed, reading: speedReading, least: 10, from: 0 });

/** The ship's altitude, on the right. */
export const altitudePart = tapePart({ name: "altitude", label: "ALT", side: 1, value: flight => flight.altitude, reading: distanceReading, least: 20, from: -Infinity });
