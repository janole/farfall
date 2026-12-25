import type { HudSize } from "./stillpine/hud-canvas.ts";
import { fitCanvas } from "./stillpine/hud-canvas.ts";

// The page's canvases over the picture: the cockpit frame, the HUD's marks in the world and its
// instruments, from back to front.

/** The 2D context of the canvas a selector finds. */
export function overlayContext(selector: string): CanvasRenderingContext2D
{
    const context = document.querySelector<HTMLCanvasElement>(selector)?.getContext("2d");
    if (!context) {throw new Error(`Farfall needs a 2D canvas at ${selector}.`);}
    return context;
}

/** Fits an overlay canvas to the window and sets it up to draw in CSS pixels from the window's centre; returns whether its size changed, which also wipes it. */
export function fitOverlay(context: CanvasRenderingContext2D, size: HudSize): boolean
{
    const changed = fitCanvas(context.canvas, size);
    context.setTransform(size.ratio, 0, 0, size.ratio, innerWidth / 2 * size.ratio, innerHeight / 2 * size.ratio);
    return changed;
}
