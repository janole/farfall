import type { Rect } from "./hud-callouts.ts";
import type { HudDrawing, HudFrame, HudPart } from "./hud-part.ts";
import type { Look } from "./looks.ts";
import type { HudRole } from "./palette.ts";
import type { HudSize } from "./stillpine/hud-canvas.ts";
import { fitCanvas } from "./stillpine/hud-canvas.ts";
import { createPen } from "./stillpine/hud-pen.ts";

// A canvas the HUD's parts share. Each part is wiped and redrawn on its own, only when what it
// shows, its place or the look has changed, together with any part that reaches into its box.
// Adapted from Stillpine's src/hud.ts (7853cb1) by the same author. It gets its canvas handed in, so it runs in Node.

/** For the checks: whether a part shows, and how often it was drawn since the last reset. */
export interface PartState {
    visible: boolean;
    draws: number;
}

/** A rectangle of device pixels. */
type Area = [x: number, y: number, width: number, height: number];

/** A part with what is on the canvas now. */
interface Placed {
    name: string;
    drawing: HudDrawing;
    /** What was last drawn and where, or undefined to draw it again. */
    drawn: string | undefined;
    /** Where this frame wants it: its origin in HUD units, its own scale and the device pixels it may touch. */
    next: { x: number; y: number; scale: number; area: Area } | undefined;
    /** The device pixels it may have touched. */
    wipe?: Area;
    draws: number;
}

/** The device pixels a part can touch: its box, rounded outwards. */
function footprint([left, top, right, bottom]: HudDrawing["box"], x: number, y: number, own: number, scale: number): Area
{
    const x0 = Math.floor((x + left * own) * scale);
    const y0 = Math.floor((y + top * own) * scale);
    return [x0, y0, Math.ceil((x + right * own) * scale) - x0, Math.ceil((y + bottom * own) * scale) - y0];
}

function meet([x, y, width, height]: Area, [left, top, across, down]: Area = [0, 0, 0, 0]): boolean
{
    return x < left + across && x + width > left && y < top + down && y + height > top;
}

/** Sets up the parts on their canvas. */
export function createHudLayer(context: CanvasRenderingContext2D, first: readonly HudPart[], look: Look)
{
    const pen = createPen<HudRole, Look>(context, look);
    const place = (parts: readonly HudPart[]): Placed[] => parts.map(({ name, create }) => ({ name, drawing: create(), drawn: undefined, next: undefined, draws: 0 }));
    let parts = first;
    let placed = place(parts);
    /** Whether what is on the canvas is of parts it no longer has. */
    let stale = false;

    /** Works out what a part shows and where; returns whether that differs from what is on the canvas. */
    const read = (entry: Placed, frame: HudFrame, size: HudSize): boolean =>
    {
        const { drawing } = entry;
        const shown = drawing.read(frame);
        const [x, y] = drawing.origin(size);
        const scale = drawing.scale?.(size) ?? 1;
        entry.next = shown === undefined ? undefined : { x, y, scale, area: footprint(drawing.box, x, y, scale, size.unit * size.ratio) };
        const wanted = shown === undefined ? "" : `${shown}@${String(x)},${String(y)},${String(scale)}`;
        if (wanted === entry.drawn) {return false;}
        entry.drawn = wanted;
        return true;
    };

    /** The parts to draw again: the changed ones, and whatever shares pixels with one of those. */
    const spread = (changed: Set<Placed>): Set<Placed> =>
    {
        // A set's loop also reaches what is added on the way.
        for (const { wipe, next } of changed)
        {
            for (const other of placed)
            {
                if (!changed.has(other) && other.wipe && [wipe, next?.area].some(area => area && meet(area, other.wipe))) {changed.add(other);}
            }
        }
        return changed;
    };

    const draw = (entry: Placed, { unit, ratio }: HudSize): void =>
    {
        if (!entry.next) {return;}
        const { x, y, scale: own, area } = entry.next;
        const scale = unit * ratio;
        entry.wipe = area;
        entry.draws++;
        context.save();
        context.beginPath();
        context.rect(...area);
        context.clip();
        context.setTransform(scale * own, 0, 0, scale * own, x * scale, y * scale);
        pen.setUnit(unit * own);
        entry.drawing.draw(pen);
        context.restore();
    };

    return {
        /** Shows what the frame asks for; call once per frame. */
        update: (frame: HudFrame, size: HudSize): void =>
        {
            if (fitCanvas(context.canvas, size))
            {
                for (const entry of placed) {Object.assign(entry, { drawn: undefined, wipe: undefined });}
            }
            if (stale)
            {
                stale = false;
                context.resetTransform();
                context.clearRect(0, 0, context.canvas.width, context.canvas.height);
            }
            const changed = spread(new Set(placed.filter(entry => read(entry, frame, size))));
            if (changed.size === 0) {return;}
            context.resetTransform();
            for (const entry of changed)
            {
                if (entry.wipe) {context.clearRect(...entry.wipe);}
                entry.wipe = undefined;
            }
            for (const entry of placed) {if (changed.has(entry)) {draw(entry, size);}}
        },
        /** Draws the parts of a look, all of them again; also call it after its typeface has loaded. */
        restyle: (next: Look, wanted = parts): void =>
        {
            pen.restyle(next);
            if (wanted !== parts)
            {
                parts = wanted;
                placed = place(parts);
                stale = true;
            }
            for (const entry of placed) {entry.drawn = undefined;}
        },
        state: (): Record<string, PartState> => Object.fromEntries(placed.map(({ name, wipe, draws }) => [name, { visible: wipe !== undefined, draws }])),
        /** The boxes of the parts that show, by name, in CSS pixels from the window's top left corner. */
        boxes: (ratio: number): Record<string, Rect> => Object.fromEntries(placed.flatMap(({ name, wipe }) =>
        {
            if (!wipe) {return [];}
            const [x, y, width, height] = wipe.map(length => length / ratio) as Area;
            return [[name, { left: x, right: x + width, top: y, bottom: y + height }]];
        })),
        resetCounts: (): void => { for (const entry of placed) {entry.draws = 0;} },
    };
}
