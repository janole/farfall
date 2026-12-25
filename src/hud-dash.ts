import type { FlightReadings } from "./hud-flight.ts";
import type { HudDrawing, HudFrame, HudPart } from "./hud-part.ts";
import type { HudPen } from "./looks.ts";
import { distanceReading, signed, speedReading } from "./readings.ts";
import type { HudSize } from "./stillpine/hud-canvas.ts";
import { approachHeight } from "./trip.ts";

// What the flight instruments of the looks beside the green one have in common: their place round
// the middle of the window, scales and texts, the heading on a ring, the boost and the minimal
// HUD's large figures. What never moves (rings, dimmed scales, the soft shade behind) is a part of
// the backdrop, so that a frame draws only what changes.

/** Half the width and height the instruments round the middle need, in HUD units; in a smaller window they shrink, down to the least scale. */
const needed = { across: 660, up: 445, least: 0.7 };
/** The steps a fade moves in, too fine to see. */
const fadeSteps = 50;

/** The size of instruments that sit round the middle of the window. */
export function centredScale({ width, height }: HudSize): number
{
    return Math.max(needed.least, Math.min(1, width / 2 / needed.across, height / 2 / needed.up));
}

/** Puts a part round the middle of the window, shrunk with all others there. */
export const centred: Pick<HudDrawing, "origin" | "scale"> = {
    origin: ({ width, height }) => [width / 2, height / 2],
    scale: centredScale,
};

/** A number kept within limits. */
export function clamp(v: number, low: number, high: number): number
{
    return Math.max(low, Math.min(high, v));
}

/** A fade in steps, so that a frame without a visible change draws nothing. */
export function stepped(share: number): number
{
    return Math.round(share * fadeSteps) / fadeSteps;
}

/** A part of the backdrop that shows in one mode of the HUD and never changes there. */
export function stillPart(name: string, mode: HudFrame["mode"], drawing: Omit<HudDrawing, "read">): HudPart
{
    return { name, create: () => ({ ...drawing, read: frame => frame.mode === mode ? "" : undefined }) };
}

/** Where the throttle's zero is on a scale of one quarter astern and three quarters ahead. */
export const leverZero = 0.25;

/** Where a throttle is on that scale. */
export function leverShare(throttle: number): number
{
    return leverZero + (throttle < 0 ? leverZero : 1 - leverZero) * throttle;
}

/** The throttle as its scale shows it: at the start it runs up to full and back once, as a car's needles do. */
export function sweptLever(throttle: number, sweep: number): number
{
    if (sweep >= 1) {return leverShare(throttle);}
    const run = Math.sin(Math.PI * sweep);
    return leverShare(throttle * sweep * (1 - run) + run);
}

/** The heights marked on the radar altimeter's scale. */
export const radarMarks = [50, 200, 500, 1000] as const;

/** Where a height is on the radar altimeter's scale, from 0 to 1, finer towards the ground. */
export function radarPlace(height: number): number
{
    return Math.sqrt(clamp(height / approachHeight, 0, 1));
}

/** A number with a real minus sign. */
export function withMinus(text: string): string
{
    return text.replace("-", "−");
}

/** The throttle in words. */
export function throttleText({ throttle }: FlightReadings): string
{
    return withMinus(`THR ${(throttle * 100).toFixed(0)} %`);
}

/** The speed limit in words. */
export function limitText({ limit }: FlightReadings): string
{
    const { value, unit } = speedReading(limit);
    return `MAX ${value} ${unit}`;
}

/** The rate of climb in words. */
export function climbText({ climb }: FlightReadings): string
{
    const rate = speedReading(climb);
    return withMinus(`V/S ${signed(rate)} ${rate.unit}`);
}

/** The height above the ground in words. */
export function radarText({ height }: FlightReadings): string
{
    return `RDR ${height.toFixed(0)} m`;
}

/** The states a few to a line, so that what is under them stays clear of the scanner. */
export function inRows<Item>(items: readonly Item[], perRow: number): Item[][]
{
    return Array.from({ length: Math.ceil(items.length / perRow) }, (_, i) => items.slice(i * perRow, (i + 1) * perRow));
}

/** What a scale's mark says; without `toLocaleString`, whose options take longer to read than the whole text to draw. */
export function markText(value: number): string
{
    return withMinus(String(Number(value.toFixed(3))));
}

/** Keeps the path of each step a scale moves in, since the steps come round again with every mark; `make` adds a step's lines. */
export function keptPaths(make: (path: Path2D, step: number) => void): (step: number) => Path2D
{
    const paths = new Map<number, Path2D>();
    return step =>
    {
        const known = paths.get(step);
        if (known) {return known;}
        const path = new Path2D();
        make(path, step);
        paths.set(step, path);
        return path;
    };
}

/** The boost meter as it is drawn: the charge left in steps too fine to see. */
export interface BoostView
{
    charge: number;
    cooling: boolean;
    active: boolean;
}

const boost = { width: 74, height: 7, steps: 500 };

/** The combat drive's boost in steps, or null in the cruise drive. */
export function readBoost({ boost: meter }: FlightReadings): BoostView | null
{
    return meter && { charge: Math.round(meter.charge * boost.steps) / boost.steps, cooling: meter.cooling, active: meter.active };
}

/** Draws the boost: a bar of the charge left that ends at x, its name before it, with an arrow while it pushes. */
export function drawBoost(pen: HudPen, { charge, cooling, active }: BoostView, x: number, y: number): void
{
    const alpha = cooling ? 0.5 : 1;
    const left = x - boost.width;
    const top = y - boost.height / 2;
    if (charge > 0) {pen.fill(path => { path.rect(left, top, boost.width * charge, boost.height); }, "hud", 0.9 * alpha);}
    pen.line(path => { path.rect(left, top, boost.width, boost.height); }, "hud", 1.1, { alpha: 0.8 * alpha });
    // An arrow of our own: the typefaces have none.
    if (active)
    {
        pen.fill(path =>
        {
            path.moveTo(left - 17, y - 5);
            path.lineTo(left - 9, y);
            path.lineTo(left - 17, y + 5);
            path.closePath();
        }, "hud");
    }
    pen.text(cooling ? "COOLING" : "BOOST", left - (active ? 23 : 9), y, 14, "hudInk", { align: "right", alpha });
}

/** What a compass says at a heading. */
export function headingLabel(degrees: number): string
{
    const whole = (degrees % 360 + 360) % 360;
    return { 0: "N", 90: "E", 180: "S", 270: "W" }[whole] ?? String(whole).padStart(3, "0");
}

/** A heading in whole degrees, as three figures. */
export function bearing(degrees: number): string
{
    return `${String(Math.round(degrees) % 360).padStart(3, "0")}°`;
}

/** How far a heading's scale reaches to each side in degrees, a degree's length, and the steps it moves in, too fine to see. */
const compass = { reach: 26, perDegree: 7, finest: 0.04 };
/** The degrees after which a heading's marks look the same again. */
const compassPeriod = 10;

/** The heading as this frame shows it, or undefined where it means nothing. */
export function readHeading({ mode, flight }: HudFrame): { heading: number; alpha: number; text: string } | undefined
{
    const alpha = stepped(flight.near);
    if (mode !== "full" || alpha === 0) {return undefined;}
    const heading = Math.round(flight.heading / compass.finest) * compass.finest;
    return { heading, alpha, text: `${heading.toFixed(2)} ${String(alpha)}` };
}

/** The lowest a compass draws below its highest point. */
export const compassDepth = 42;

/** A ring the heading runs along, seen from inside: its radius and what sets its drawing apart; the origin is its highest point. */
export interface CompassRing extends Pick<HudDrawing, "origin" | "scale">
{
    radius: number;
    bold: boolean;
    figures: number;
}

/** The heading on a ring, with the ring itself on the backdrop. */
export function compassParts({ radius, bold, figures, ...place }: CompassRing): { still: HudPart; live: HudPart }
{
    const perDegree = compass.perDegree / radius;
    const spot = (degrees: number, r: number): [x: number, y: number] => [r * Math.sin(degrees * perDegree), radius - r * Math.cos(degrees * perDegree)];
    const still: HudPart = {
        name: "headingRing",
        create: () =>
        {
            let alpha = 0;
            return {
                ...place,
                box: [-206, -20, 206, 62],
                read: frame =>
                {
                    alpha = readHeading(frame)?.alpha ?? 0;
                    return alpha > 0 ? String(alpha) : undefined;
                },
                draw: pen =>
                {
                    pen.line(path => { path.arc(0, radius, radius, -Math.PI / 2 - compass.reach * perDegree, -Math.PI / 2 + compass.reach * perDegree); }, "hud", bold ? 3 : 1.6, { alpha, glow: 1 });
                    pen.fill(path =>
                    {
                        path.moveTo(0, 3);
                        path.lineTo(-7, 13);
                        path.lineTo(7, 13);
                        path.closePath();
                    }, "hud", alpha);
                },
            };
        },
    };
    const live: HudPart = {
        name: "heading",
        create: () =>
        {
            let heading = 0;
            let alpha = 0;
            const reach = compass.reach - 0.5;
            const ticks = keptPaths((path, step) =>
            {
                const past = step * compass.finest;
                for (let mark = Math.ceil((past - reach) / 5) * 5; mark <= past + reach; mark += 5)
                {
                    path.moveTo(...spot(mark - past, radius));
                    path.lineTo(...spot(mark - past, radius + (mark % compassPeriod === 0 ? 11 : 6)));
                }
            });
            return {
                ...place,
                box: [-202, -34, 202, compassDepth],
                read: frame =>
                {
                    const next = readHeading(frame);
                    if (next) {({ heading, alpha } = next);}
                    return next?.text;
                },
                draw: pen =>
                {
                    const step = Math.round(heading / compass.finest) % Math.round(compassPeriod / compass.finest);
                    pen.line(ticks(step), "hud", bold ? 2 : 1.4, { alpha, cap: "butt" });
                    for (let mark = Math.ceil((heading - reach) / compassPeriod) * compassPeriod; mark <= heading + reach; mark += compassPeriod)
                    {
                        const cardinal = mark % 90 === 0;
                        const ending = clamp((reach - Math.abs(mark - heading)) / 4, 0, 1);
                        pen.text(headingLabel(mark), ...spot(mark - heading, radius + 21), cardinal ? 18 : 14, cardinal ? "hud" : "hudInk", { alpha: alpha * ending, kept: true });
                    }
                    pen.digits(bearing(heading), 0, 28, figures, "hudInk", { alpha });
                },
            };
        },
    };
    return { still, live };
}

/** The minimal HUD's two numbers in large figures of a size: the speed left of the middle, the height above the ground right of it. */
export function readoutParts(size: number): { still: HudPart; live: HudPart }
{
    const still = stillPart("readoutsShade", "minimal", {
        ...centred,
        box: [-490, -72, 470, 72],
        draw: pen =>
        {
            pen.shade(-370, 0, 120, 0.2, 0.6);
            pen.shade(350, 0, 120, 0.2, 0.6);
        },
    });
    const live: HudPart = {
        name: "readouts",
        create: () =>
        {
            let speed = speedReading(0);
            let height = distanceReading(0);
            return {
                ...centred,
                box: [-600, -36, 600, 36],
                read: ({ mode, flight }) =>
                {
                    if (mode !== "minimal") {return undefined;}
                    speed = speedReading(flight.speed);
                    height = distanceReading(flight.height);
                    return `${speed.value} ${speed.unit}|${height.value} ${height.unit}`;
                },
                draw: pen =>
                {
                    pen.digits(speed.value, -330, 0, size, "hudInk", { align: "right", glow: true });
                    pen.text(speed.unit, -322, size * 0.2, 15, "hudInk", { align: "left" });
                    const width = pen.digits(withMinus(height.value), 310, 0, size, "hudInk", { align: "left", glow: true });
                    pen.text(height.unit, 318 + width, size * 0.2, 15, "hudInk", { align: "left" });
                },
            };
        },
    };
    return { still, live };
}
