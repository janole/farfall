import type { Role } from "./palette.ts";
import { cssColor } from "./palette.ts";

// The pen the HUD is drawn with: thin bright lines and text on a 2D canvas over the picture, each
// with a dark edge under it, so they read over snow and bright clouds as well as against space.
// Lengths are in CSS pixels; the canvas holds device pixels, so lines stay crisp.

/** Adds lines to the path being drawn. */
type Build = (path: CanvasRenderingContext2D) => void;

/** How a mark looks; `size` is a line's width or a text's height, in CSS pixels. */
interface Ink {
    role?: Role;
    alpha?: number;
    size?: number;
    align?: CanvasTextAlign;
}

/** As in src/renderer.ts: more device pixels per CSS pixel than this show no difference. */
const maxPixelRatio = 2;
/** The dark edge's strength and its width on each side of a line. */
const edgeAlpha = 0.5;
const edgeWidth = 1.3;

/** The 2D context of the canvas a selector finds. */
export function overlayContext(selector: string): CanvasRenderingContext2D
{
    const context = document.querySelector<HTMLCanvasElement>(selector)?.getContext("2d");
    if (!context) {throw new Error(`Farfall needs a 2D canvas at ${selector}.`);}
    return context;
}

/** Fits an overlay canvas to the window and sets it up to draw in CSS pixels; returns whether its size changed, which also wipes it. */
export function fitOverlay(context: CanvasRenderingContext2D): boolean
{
    const { canvas } = context;
    const ratio = Math.min(devicePixelRatio, maxPixelRatio);
    const width = Math.round(innerWidth * ratio);
    const height = Math.round(innerHeight * ratio);
    const changed = canvas.width !== width || canvas.height !== height;
    if (changed)
    {
        canvas.width = width;
        canvas.height = height;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    return changed;
}

const context = overlayContext("#hud");
const edge = cssColor("hudEdge");

/** Wipes the HUD and puts the origin at the window's centre. */
export function beginHud(): void
{
    fitOverlay(context);
    context.clearRect(0, 0, innerWidth, innerHeight);
    context.translate(innerWidth / 2, innerHeight / 2);
    context.lineJoin = "round";
    context.textBaseline = "middle";
}

/** Runs a drawing with the origin moved and turned clockwise by an angle. */
export function turned(x: number, y: number, angle: number, drawing: () => void): void
{
    context.save();
    context.translate(x, y);
    context.rotate(angle);
    drawing();
    context.restore();
}

/** Strokes everything the callback adds to one path. */
export function stroke(build: Build, { role = "hud", alpha = 1, size = 1.6 }: Ink = {}): void
{
    context.beginPath();
    build(context);
    context.globalAlpha = alpha * edgeAlpha;
    context.strokeStyle = edge;
    context.lineWidth = size + 2 * edgeWidth;
    context.stroke();
    context.globalAlpha = alpha;
    context.strokeStyle = cssColor(role);
    context.lineWidth = size;
    context.stroke();
}

/** Fills what the callback adds to one path. */
export function fill(build: Build, { role = "hud", alpha = 1 }: Ink = {}): void
{
    context.beginPath();
    build(context);
    context.globalAlpha = alpha * edgeAlpha;
    context.strokeStyle = edge;
    context.lineWidth = 2 * edgeWidth;
    context.stroke();
    context.globalAlpha = alpha;
    context.fillStyle = cssColor(role);
    context.fill();
}

/** Writes a text centred vertically on y. */
export function write(text: string, x: number, y: number, { role = "hud", alpha = 1, size = 14, align = "left" }: Ink = {}): void
{
    context.font = `600 ${size.toFixed(1)}px ui-monospace, Menlo, Consolas, monospace`;
    context.textAlign = align;
    context.globalAlpha = alpha * edgeAlpha * 1.3;
    context.strokeStyle = edge;
    context.lineWidth = 2.4 * edgeWidth;
    context.strokeText(text, x, y);
    context.globalAlpha = alpha;
    context.fillStyle = cssColor(role);
    context.fillText(text, x, y);
}
