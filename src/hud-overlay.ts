import type { HudSize } from "./stillpine/hud-canvas.ts";
import { fitCanvas } from "./stillpine/hud-canvas.ts";

// The page's canvases over the picture: the HUD's marks in the world, and its instruments with
// their backdrop in an element that moves them.

/** The element of the overlay a selector finds. */
export function overlayElement(selector: string): HTMLElement
{
    const element = document.querySelector<HTMLElement>(selector);
    if (!element) {throw new Error(`Farfall needs an element at ${selector}.`);}
    return element;
}

/** The 2D context of the canvas a selector finds. */
export function overlayContext(selector: string): CanvasRenderingContext2D
{
    const context = document.querySelector<HTMLCanvasElement>(selector)?.getContext("2d");
    if (!context) {throw new Error(`Farfall needs a 2D canvas at ${selector}.`);}
    return context;
}

/** Fits an overlay canvas to the window and sets it up to draw in CSS pixels from the window's centre. */
export function fitOverlay(context: CanvasRenderingContext2D, size: HudSize): void
{
    fitCanvas(context.canvas, size);
    context.setTransform(size.ratio, 0, 0, size.ratio, innerWidth / 2 * size.ratio, innerHeight / 2 * size.ratio);
}
