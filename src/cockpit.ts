import { fitOverlay, overlayContext } from "./hud-overlay.ts";
import { cssColor } from "./palette.ts";
import type { HudSize } from "./stillpine/hud-canvas.ts";

// The cockpit view's frame: a canopy bow with two pillars and the glareshield below, on a canvas of
// its own under the HUD. It never moves against the camera, so it is drawn only when the window
// changes size.

const context = overlayContext("#cockpit");

// The opening the pilot looks through, as shares of the window from its centre.
function opening(path: CanvasRenderingContext2D, grow: number): void
{
    const w = innerWidth / 2 + grow;
    const h = innerHeight / 2 + grow;
    path.moveTo(-0.97 * w, 0.8 * h);
    path.bezierCurveTo(-0.99 * w, 0.1 * h, -0.9 * w, -0.62 * h, -0.7 * w, -0.86 * h);
    path.bezierCurveTo(-0.58 * w, -0.985 * h, 0.58 * w, -0.985 * h, 0.7 * w, -0.86 * h);
    path.bezierCurveTo(0.9 * w, -0.62 * h, 0.99 * w, 0.1 * h, 0.97 * w, 0.8 * h);
    path.bezierCurveTo(0.6 * w, 0.78 * h, 0.45 * w, 0.7 * h, 0.3 * w, 0.69 * h);
    path.lineTo(-0.3 * w, 0.69 * h);
    path.bezierCurveTo(-0.45 * w, 0.7 * h, -0.6 * w, 0.78 * h, -0.97 * w, 0.8 * h);
    path.closePath();
}

function paint(): void
{
    const [w, h] = [innerWidth / 2, innerHeight / 2];

    const body = context.createLinearGradient(0, -h, 0, h);
    body.addColorStop(0, cssColor("cockpitShade"));
    body.addColorStop(0.6, cssColor("cockpitFrame"));
    body.addColorStop(0.85, cssColor("cockpitFrame"));
    body.addColorStop(1, cssColor("cockpitShade"));
    context.fillStyle = body;
    context.beginPath();
    context.rect(-w, -h, 2 * w, 2 * h);
    opening(context, 0);
    context.fill("evenodd");

    // The seal round the glass, then the light that catches its edge.
    for (const [role, width, grow] of [["cockpitShade", 7, 4], ["cockpitRim", 1.5, 9]] as const)
    {
        context.strokeStyle = cssColor(role);
        context.lineWidth = width;
        context.beginPath();
        opening(context, grow);
        context.stroke();
    }

    // The HUD's projector on the glareshield: a dark well with its lens lit from below.
    context.fillStyle = cssColor("cockpitShade");
    context.beginPath();
    context.roundRect(-0.17 * w, 0.75 * h, 0.34 * w, 0.12 * h, 0.03 * h);
    context.fill();
    const lens = context.createRadialGradient(0, 0.81 * h, 0, 0, 0.81 * h, 0.15 * w);
    lens.addColorStop(0, cssColor("hud"));
    lens.addColorStop(1, cssColor("cockpitShade"));
    context.globalAlpha = 0.3;
    context.fillStyle = lens;
    context.beginPath();
    context.roundRect(-0.155 * w, 0.77 * h, 0.31 * w, 0.08 * h, 0.02 * h);
    context.fill();
    context.globalAlpha = 1;
}

/** Shows or hides the cockpit frame; call once per frame. */
export function showCockpit(shown: boolean, size: HudSize): void
{
    const { canvas } = context;
    if (canvas.hidden === shown) {canvas.hidden = !shown;}
    if (shown && fitOverlay(context, size)) {paint();}
}
