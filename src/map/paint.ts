import type { Lines } from "./outlines.ts";
import type { MapSheet } from "./sheet.ts";

// Paints the ground of a sheet, water and roads, as a picture with the sheet's up at its top. What
// stays upright on a map, the settlements and their names, is not in it. The painting is that of
// Stillpine's src/map-paint.ts, by the same author, reworked for lines in flat arrays. It gets its
// canvas handed in, so it runs in a worker and in Node.

/** The colours of the ground and how it is drawn, as a look of the HUD has them. */
export interface GroundInk
{
    /** The water, or what a planet has in its place. */
    water: string;
    highway: string;
    lane: string;
    edge: string;
    /** The light round highways, or none for flat drawing. */
    glow?: string;
    /** What the widths of roads are multiplied by. */
    bold: number;
}

/** What to paint. */
export interface GroundPicture
{
    sheet: Pick<MapSheet, "reach" | "water" | "highways" | "lanes">;
    ink: GroundInk;
    /** The picture's side in pixels, for the square as far as the sheet reaches. */
    side: number;
    /** The pixels a width of 1 has. */
    unit: number;
}

/** How strongly water covers what is under it, and the widths of its shore, of the roads and what those have round them. */
const waterFill = 0.34;
const widths = { shore: 1.8, lane: 1.8, highway: 3.4, edge: 3.4, glow: 9.6 } as const;

/** Paints a sheet's ground. */
export function paintGround(context: OffscreenCanvasRenderingContext2D, { sheet, ink, side, unit }: GroundPicture): void
{
    const scale = side / 2 / sheet.reach;
    const trace = ({ points, starts }: Lines): void =>
    {
        context.beginPath();
        for (let n = 0; n + 1 < starts.length; n++)
        {
            for (let i = starts[n] ?? 0, first = i; i < (starts[n + 1] ?? 0); i++)
            {
                const [x, y] = [side / 2 + (points[2 * i] ?? 0) * scale, side / 2 - (points[2 * i + 1] ?? 0) * scale];
                if (i === first) {context.moveTo(x, y);}
                else {context.lineTo(x, y);}
            }
        }
    };
    const stroke = (colour: string, width: number, alpha: number): void =>
    {
        context.globalAlpha = alpha;
        context.strokeStyle = colour;
        context.lineWidth = width * unit;
        context.stroke();
    };
    context.lineCap = context.lineJoin = "round";

    trace(sheet.water);
    context.globalAlpha = waterFill;
    context.fillStyle = ink.water;
    context.fill("evenodd");
    stroke(ink.water, widths.shore, 1);

    trace(sheet.lanes);
    stroke(ink.edge, widths.lane + widths.edge, 0.6);
    stroke(ink.lane, widths.lane * ink.bold, 0.8);

    trace(sheet.highways);
    stroke(ink.edge, widths.highway + widths.edge, 0.6);
    if (ink.glow) {stroke(ink.glow, widths.highway + widths.glow, 0.16);}
    stroke(ink.highway, widths.highway * ink.bold, 1);
}
