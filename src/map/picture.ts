import type { Look } from "../looks.ts";
import type { Planet } from "../system.ts";
import { askPicture } from "./ask.ts";
import type { PictureAnswer } from "./paint-worker.ts";
import type { MapSheet } from "./sheet.ts";

// Has a sheet's ground painted for a map in a look of the HUD: the colours by what fills the seas of
// the planet, the size and the widths of lines by how large the map is on the screen.

/** The map a picture is for. */
export interface PictureUse {
    /** The map's radius in device pixels, and how far it shows the ground, in metres. */
    radius: number;
    shown: number;
    /** The device pixels a width of 1 has. */
    unit: number;
}

/** The largest side of a picture, in pixels; in very large windows it is a little soft instead. */
const largestSide = 2048;

/** Asks for the picture of a sheet on a planet; resolves to it and its side in pixels. */
export async function paintSheet({ reach, water, highways, lanes }: MapSheet, { terrain: { kind } }: Planet, { colours, glow, map: { bold } }: Look, { radius, shown, unit }: PictureUse): Promise<PictureAnswer & { side: number }>
{
    const wide = 2 * radius * reach / shown;
    const side = Math.min(largestSide, Math.ceil(wide));
    const ink = {
        water: kind === "volcanic" ? colours.hudLava : kind === "ice" ? colours.hudIce : colours.hudWater,
        highway: colours.hud, lane: colours.hudInk, edge: colours.hudEdge, glow, bold,
    };
    return { ...await askPicture({ sheet: { reach, water, highways, lanes }, ink, side, unit: unit * side / wide }), side };
}
