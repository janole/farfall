import type { EdgeLimits, Rect } from "./hud-callouts.ts";
import { drawBrackets, drawEdge, inReach, lineWidth, overlap, writeBeside } from "./hud-callouts.ts";
import type { HudPen, Look } from "./looks.ts";
import { worded } from "./looks.ts";
import { distanceReading } from "./readings.ts";
import { focalLength, viewBearing } from "./renderer.ts";
import type { PlaceMark, PlacesView } from "./settlements/places.ts";

// The settlements on the HUD: brackets round the one the pilot means, with its name, kind and
// distance, or an arrow at the window's edge when it is out of view; near its landing pad, the pad
// instead, until the ship is down over it. The full HUD also puts a small mark and a name on a stalk
// over the others in sight, the bigger ones first, as far as their names don't cover each other.

/** The brackets' smallest and largest half width, in HUD units. */
const smallest = 13;
const largest = 90;
/** At most this many other places are named. */
const mostOthers = 5;
/** A stalk's height, in HUD units. */
const stalk = 26;

/** What a place is, in one line for the scanner. */
export function placeCaption({ picked, pad }: PlacesView, look: Look): string
{
    const { name, kind } = pad ?? picked;
    return `${worded(look, name)} · ${worded(look, kind)}`;
}

function placeLines({ picked, pad }: PlacesView, look: Look): string[]
{
    const { name, kind, distance } = pad ?? picked;
    const { value, unit } = distanceReading(distance);
    return [worded(look, name), `${worded(look, kind)} · ${value} ${unit}`];
}

function drawOther(pen: HudPen, { name, kind, position }: PlaceMark, taken: readonly Rect[], s: number, edge: EdgeLimits): Rect | null
{
    const { x, y, ahead } = viewBearing(position);
    const [px, py] = [x * innerWidth / 2, -y * innerHeight / 2];
    if (!ahead || !inReach(px, py, s, edge)) {return null;}
    const nameSize = pen.style().marks.text.other;
    const text = `${worded(pen.style(), name)} · ${worded(pen.style(), kind)}`;
    const [wide, high] = [lineWidth(pen, text, nameSize * s) / 2 + 6 * s, nameSize * 0.8 * s];
    const middle = py - (stalk + 10) * s;
    const box = { left: px - wide, right: px + wide, top: middle - high, bottom: middle + high };
    if (taken.some(other => overlap(box, other))) {return null;}
    pen.line(path =>
    {
        path.moveTo(px + 3 * s, py);
        path.arc(px, py, 3 * s, 0, 2 * Math.PI);
        path.moveTo(px, py - 3 * s);
        path.lineTo(px, py - stalk * s);
    }, "hudTarget", 1.3 * s, { alpha: 0.75 });
    pen.text(text, px, middle, nameSize * s, "hudTarget", { alpha: 0.9 });
    return box;
}

/** Draws the settlements where they are seen, the lines kept off the nose mark at `sight` the edge arrow within the limits and off the target's at `target`, and the names off the `instruments`; returns the room the names in sight take. */
export function drawPlaces(pen: HudPen, view: PlacesView, s: number, full: boolean, edge: EdgeLimits, sight: { x: number; y: number } | null, target: Rect | null, instruments: readonly Rect[]): Rect[]
{
    const { position, distance, radius } = view.pad ?? view.picked;
    const { x, y, ahead } = viewBearing(position);
    const [px, py] = [x * innerWidth / 2, -y * innerHeight / 2];
    const lines = placeLines(view, pen.style());
    const names: Rect[] = [];
    const taken = [...instruments];
    const down = view.pad !== null && distance < radius;
    if (sight) {taken.push({ left: sight.x - 60 * s, right: sight.x + 60 * s, top: sight.y - 20 * s, bottom: sight.y + 20 * s });}
    if (!down && ahead && inReach(px, py, s, edge))
    {
        const half = Math.min(Math.max(focalLength() * radius / Math.max(distance, 1), smallest * s), largest * s);
        drawBrackets(pen, px, py, half, s);
        names.push(writeBeside(pen, lines, px, py, half, s, edge, sight, "hudTarget", instruments));
        taken.push({ left: px - half, right: px + half, top: py - half, bottom: py + half });
    }
    else if (!down) {drawEdge(pen, px, py, lines, s, edge, "hudTarget", target);}
    if (!full) {return names;}
    let named = 0;
    for (const other of view.others)
    {
        const name = named < mostOthers ? drawOther(pen, other, [...taken, ...names], s, edge) : null;
        if (!name) {continue;}
        names.push(name);
        named++;
    }
    return names;
}
