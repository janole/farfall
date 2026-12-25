import type { HudDrawing, HudFrame, HudPart } from "./hud-part.ts";
import type { Look } from "./looks.ts";
import type { HudSize } from "./stillpine/hud-canvas.ts";
import { fitCanvas } from "./stillpine/hud-canvas.ts";
import { createPen } from "./stillpine/hud-pen.ts";

// The canvas the HUD's parts share. Each part is wiped and redrawn on its own, only when what it
// shows, its place or the look has changed. Adapted from Stillpine's src/hud.ts (7853cb1) by the
// same author. It gets its canvas handed in, so it runs in Node.

/** For the checks: whether a part shows, and how often it was drawn since the last reset. */
export interface PartState {
    visible: boolean;
    draws: number;
}

/** A part with what is on the canvas now. */
interface Placed {
    name: string;
    drawing: HudDrawing;
    /** What was last drawn and where, or undefined to draw it again. */
    drawn: string | undefined;
    /** The device pixels it may have touched. */
    wipe?: [x: number, y: number, width: number, height: number];
    draws: number;
}

/** The device pixels a part can touch: its box, rounded outwards. */
function footprint([left, top, right, bottom]: HudDrawing["box"], x: number, y: number, scale: number): [number, number, number, number]
{
    const x0 = Math.floor((x + left) * scale);
    const y0 = Math.floor((y + top) * scale);
    return [x0, y0, Math.ceil((x + right) * scale) - x0, Math.ceil((y + bottom) * scale) - y0];
}

/** Sets up the parts on their canvas. */
export function createHudLayer(context: CanvasRenderingContext2D, parts: readonly HudPart[], look: Look)
{
    const pen = createPen(context, look);
    const placed: Placed[] = parts.map(({ name, create }) => ({ name, drawing: create(), drawn: undefined, draws: 0 }));

    const render = (entry: Placed, frame: HudFrame, size: HudSize): void =>
    {
        const { drawing } = entry;
        const shown = drawing.read(frame);
        const [x, y] = drawing.origin(size);
        const drawn = shown === undefined ? "" : `${shown}@${String(x)},${String(y)}`;
        if (drawn === entry.drawn) {return;}
        entry.drawn = drawn;
        context.resetTransform();
        if (entry.wipe) {context.clearRect(...entry.wipe);}
        entry.wipe = undefined;
        if (shown === undefined) {return;}
        const scale = size.unit * size.ratio;
        entry.wipe = footprint(drawing.box, x, y, scale);
        entry.draws++;
        context.save();
        context.beginPath();
        context.rect(...entry.wipe);
        context.clip();
        context.setTransform(scale, 0, 0, scale, x * scale, y * scale);
        pen.setUnit(size.unit);
        drawing.draw(pen);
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
            for (const entry of placed) {render(entry, frame, size);}
        },
        /** Draws every part again in a look, also after its typeface has loaded. */
        restyle: (next: Look): void =>
        {
            pen.restyle(next);
            for (const entry of placed) {entry.drawn = undefined;}
        },
        state: (): Record<string, PartState> => Object.fromEntries(placed.map(({ name, wipe, draws }) => [name, { visible: wipe !== undefined, draws }])),
        resetCounts: (): void => { for (const entry of placed) {entry.draws = 0;} },
    };
}
