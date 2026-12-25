// Fits an overlay canvas to the window and scales what is drawn on it. Knows nothing about the
// game, like the pen.

/** As for the picture: more device pixels per CSS pixel than this show no difference. */
const maxPixelRatio = 2;
/** The window the HUD is designed for, in CSS pixels, and the least and most it is scaled by. */
const design = { width: 1600, height: 900, smallest: 0.6, largest: 2 };

/** A window measured in HUD units, one of which is `unit` CSS pixels; `ratio` is device pixels per CSS pixel. */
export interface HudSize
{
    width: number;
    height: number;
    unit: number;
    ratio: number;
}

/** The HUD's size in a window, so it covers the same share of the picture on most screens, times the player's `scale`. */
export function hudSize(width: number, height: number, pixelRatio: number, scale = 1): HudSize
{
    const unit = Math.min(design.largest, Math.max(design.smallest, Math.min(width / design.width, height / design.height))) * scale;
    return { width: width / unit, height: height / unit, unit, ratio: Math.min(pixelRatio, maxPixelRatio) };
}

/** Gives the canvas the window's device pixels; returns whether that changed, which also wipes it. */
export function fitCanvas(canvas: HTMLCanvasElement, { width, height, unit, ratio }: HudSize): boolean
{
    const across = Math.round(width * unit * ratio);
    const down = Math.round(height * unit * ratio);
    if (canvas.width === across && canvas.height === down) {return false;}
    canvas.width = across;
    canvas.height = down;
    return true;
}
