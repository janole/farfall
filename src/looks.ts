import type { HudRole } from "./palette.ts";
import { cssColor } from "./palette.ts";
import type { Pen, PenStyle } from "./stillpine/hud-pen.ts";

// The HUD's looks, as data: the colour for every role, the lettering and how lines end. So far
// there is one, mint green lines in the system's monospaced font. Adapted from Stillpine's
// src/looks.ts (7853cb1) by the same author. It touches the page only when a typeface is loaded.

/** The pen everything on the HUD is drawn with. */
export type HudPen = Pen<HudRole>;

/** One look of the HUD. */
export interface Look extends PenStyle<HudRole>
{
    /** The typeface to load before `family` can show it, with its files by weight; none for the system's own. */
    typeface?: { name: string; files: Record<number, string> };
}

/** Mint green in the system's monospaced font. */
export const green: Look = {
    colours: {
        hud: cssColor("hud"),
        hudBright: cssColor("hudBright"),
        hudTarget: cssColor("hudTarget"),
        hudTraffic: cssColor("hudTraffic"),
        hudShield: cssColor("hudShield"),
        hudCaution: cssColor("hudCaution"),
        hudDanger: cssColor("hudDanger"),
        hudEdge: cssColor("hudEdge"),
    },
    edge: cssColor("hudEdge"),
    family: "ui-monospace, Menlo, Consolas, monospace",
    strong: 600,
    plain: 600,
    cap: "butt",
};

/** Typefaces asked for so far, by name. */
const loading = new Map<string, Promise<unknown>>();

/** Loads the look's typeface into the page once; resolves to whether there was one to load. */
export async function loadFace({ typeface }: Look): Promise<boolean>
{
    if (!typeface) {return false;}
    const { name, files } = typeface;
    const face = loading.get(name) ?? Promise.all(Object.entries(files).map(async ([weight, url]) =>
    {
        const file = new FontFace(name, `url("${url}")`, { weight });
        await file.load();
        document.fonts.add(file);
    }));
    loading.set(name, face);
    await face;
    return true;
}
