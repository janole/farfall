import type { HudRole, LookName } from "./palette.ts";
import { hudColours } from "./palette.ts";
import type { Pen, PenStyle } from "./stillpine/hud-pen.ts";

// The HUD's four looks, as data: the colour for every role (src/palette.ts has the values), the
// lettering, how the marks in the world are drawn and how the menu wears it. What a look draws
// differently on its instruments are parts of its own, listed in src/hud-instruments.ts. Adapted
// from Stillpine's src/looks.ts (7853cb1) by the same author. It touches the page only when a
// typeface is loaded.
//
// The typefaces are Latin subsets of Saira, Barlow and Overpass, each under the SIL Open Font
// License 1.1; the licences ship as saira-, barlow- and overpass-license.txt. Letters they lack,
// such as the arrows in the menu, come from the system's own.

/** The pen everything on the HUD is drawn with. */
export type HudPen = Pen<HudRole, Look>;

/** How the marks in the world are drawn; widths are in HUD units. */
export interface MarkStyle
{
    /** The corners round a target: an angle, four arcs of a ring, rounded or short and heavy. */
    brackets: "angles" | "arcs" | "rounded" | "short";
    bracketWidth: number;
    lockWidth: number;
    chevron: { width: number; reach: number };
    noseWidth: number;
    velocityWidth: number;
    horizon: { role: HudRole; bold: number; ends: boolean; edge: number };
    /** The sizes of a mark's first line, of the others and of the names of other places, and the lines' spacing. */
    text: { first: number; rest: number; other: number; spacing: number };
}

/** How the arc of a climb or a landing is drawn. */
export interface TripStyle
{
    /** What the widths of the ground and the edge of the air are multiplied by, and the width of the way flown. */
    bold: number;
    trail: number;
    dot: number;
    /** The size of the word at liftoff and touchdown. */
    word: number;
    /** The colour of the step just reached. */
    current: HudRole;
}

/** How the scanner's disc is drawn; lengths are in HUD units. */
export interface ScannerStyle
{
    /** Half the disc's height. */
    depth: number;
    rim: { role: HudRole; width: number; alpha: number };
    /** The width of the light along the far rim, 0 without it. */
    lit: number;
    /** How strongly the disc covers the picture. */
    disc: number;
    /** A contact's size, the size of the place's name and that of the range. */
    mark: number;
    caption: number;
    range: number;
}

/** How the ground map is drawn; lengths are in HUD units. */
export interface MapStyle
{
    radius: number;
    /** How many times as high as wide the disc lies there, 1 when it faces the pilot. */
    tilt: number;
    rim: { role: HudRole; width: number; alpha: number };
    /** The width of the light along the far rim, 0 without it. */
    lit: number;
    /** From which share of the radius on the ground fades towards the rim, 1 for a sharp edge. */
    soft: number;
    /** How strongly the disc covers the picture, and how dark the shade round it is. */
    disc: number;
    shade: number;
    /** Whether a ring marks half the reach. */
    ring: boolean;
    /** What the widths of roads are multiplied by. */
    bold: number;
}

/** One look of the HUD. */
export interface Look extends PenStyle<HudRole>
{
    name: LookName;
    /** What the settings call it. */
    title: string;
    /** The typeface to load before `family` can show it, with its files by weight; none for the system's own. */
    typeface?: { name: string; files: Record<number, string> };
    /** The colour of the menu's text, and its weights. */
    menu: { ink: HudRole; strong: number; plain: number };
    /** Whether names are written in capitals. */
    capitals: boolean;
    /** Whether names that matter stand on plates, as on a road sign. */
    plates: boolean;
    /** Whether the instruments sweep in and sway with the ship. */
    moves: boolean;
    marks: MarkStyle;
    trip: TripStyle;
    scanner: ScannerStyle;
    map: MapStyle;
}

const system = "system-ui, sans-serif";
const captions = { first: 16, rest: 14, other: 14, spacing: 17.5 };

const hologram: Look = {
    name: "hologram",
    title: "Hologram",
    colours: hudColours("hologram"),
    edge: hudColours("hologram").hudEdge,
    glow: hudColours("hologram").hudGlow,
    family: `Saira, ${system}`,
    strong: 300,
    plain: 500,
    baseline: 0.35,
    cap: "round",
    typeface: {
        name: "Saira",
        files: {
            300: new URL("./fonts/saira-300.woff2", import.meta.url).href,
            500: new URL("./fonts/saira-500.woff2", import.meta.url).href,
        },
    },
    menu: { ink: "hudInk", strong: 500, plain: 500 },
    capitals: false,
    plates: false,
    moves: true,
    marks: {
        brackets: "arcs", bracketWidth: 2, lockWidth: 2.2, chevron: { width: 2, reach: 6 }, noseWidth: 2.2, velocityWidth: 2,
        horizon: { role: "hud", bold: 1, ends: true, edge: 0.75 }, text: captions,
    },
    trip: { bold: 1, trail: 4, dot: 6, word: 34, current: "hud" },
    scanner: { depth: 48, rim: { role: "hud", width: 1.4, alpha: 0.7 }, lit: 3, disc: 0.52, mark: 8, caption: 15, range: 15 },
    map: { radius: 136, tilt: 0.6, rim: { role: "hud", width: 1.4, alpha: 0.55 }, lit: 3, soft: 0.82, disc: 0.52, shade: 0.4, ring: true, bold: 1 },
};

const blend: Look = {
    name: "blend",
    title: "Blend",
    colours: hudColours("blend"),
    edge: hudColours("blend").hudEdge,
    glow: hudColours("blend").hudGlow,
    family: `Barlow, ${system}`,
    strong: 600,
    plain: 600,
    baseline: 0.35,
    cap: "round",
    typeface: {
        name: "Barlow",
        files: {
            500: new URL("./fonts/barlow-500.woff2", import.meta.url).href,
            600: new URL("./fonts/barlow-600.woff2", import.meta.url).href,
        },
    },
    menu: { ink: "hudInk", strong: 600, plain: 500 },
    capitals: false,
    plates: false,
    moves: true,
    marks: {
        brackets: "rounded", bracketWidth: 2.4, lockWidth: 2.2, chevron: { width: 2, reach: 6 }, noseWidth: 2.2, velocityWidth: 2,
        horizon: { role: "hud", bold: 1, ends: false, edge: 0.75 }, text: captions,
    },
    trip: { bold: 1.6, trail: 4, dot: 6, word: 34, current: "hud" },
    scanner: { depth: 48, rim: { role: "hud", width: 1.4, alpha: 0.7 }, lit: 5, disc: 0.55, mark: 8, caption: 15, range: 15 },
    map: { radius: 136, tilt: 0.78, rim: { role: "hud", width: 1.4, alpha: 0.55 }, lit: 5, soft: 0.82, disc: 0.55, shade: 0.4, ring: false, bold: 1 },
};

const rally: Look = {
    name: "rally",
    title: "Rally sign",
    colours: hudColours("rally"),
    edge: hudColours("rally").hudEdge,
    family: `Overpass, ${system}`,
    strong: 800,
    plain: 600,
    baseline: 0.35,
    cap: "butt",
    typeface: {
        name: "Overpass",
        files: {
            600: new URL("./fonts/overpass-600.woff2", import.meta.url).href,
            800: new URL("./fonts/overpass-800.woff2", import.meta.url).href,
        },
    },
    menu: { ink: "hudInk", strong: 800, plain: 600 },
    capitals: false,
    plates: true,
    moves: true,
    marks: {
        brackets: "short", bracketWidth: 3.4, lockWidth: 3.2, chevron: { width: 3, reach: 6 }, noseWidth: 3, velocityWidth: 2.6,
        horizon: { role: "hudInk", bold: 1.25, ends: false, edge: 0.75 }, text: captions,
    },
    trip: { bold: 1.7, trail: 5, dot: 7, word: 34, current: "hud" },
    scanner: { depth: 54, rim: { role: "hudInk", width: 3, alpha: 1 }, lit: 0, disc: 0.92, mark: 8, caption: 15, range: 15 },
    map: { radius: 112, tilt: 1, rim: { role: "hudInk", width: 4, alpha: 0.9 }, lit: 0, soft: 1, disc: 0.92, shade: 0.4, ring: false, bold: 1.5 },
};

/** Mint green lines in the system's monospaced font, the HUD's first look. */
const green: Look = {
    name: "green",
    title: "Green",
    colours: hudColours("green"),
    edge: hudColours("green").hudEdge,
    family: "ui-monospace, Menlo, Consolas, monospace",
    strong: 600,
    plain: 600,
    cap: "butt",
    menu: { ink: "hudBright", strong: 600, plain: 500 },
    capitals: true,
    plates: false,
    moves: false,
    marks: {
        brackets: "angles", bracketWidth: 1.8, lockWidth: 2, chevron: { width: 1.6, reach: 5 }, noseWidth: 2.2, velocityWidth: 2,
        horizon: { role: "hud", bold: 1, ends: false, edge: 0.5 }, text: { first: 15, rest: 13, other: 12, spacing: 17 },
    },
    trip: { bold: 1, trail: 3, dot: 6, word: 26, current: "hudBright" },
    scanner: { depth: 48, rim: { role: "hud", width: 1.4, alpha: 0.6 }, lit: 0, disc: 0.6, mark: 7, caption: 13, range: 12 },
    map: { radius: 112, tilt: 1, rim: { role: "hud", width: 1.4, alpha: 0.9 }, lit: 0, soft: 1, disc: 0.6, shade: 0, ring: false, bold: 1 },
};

/** Every look by its name in the address and the settings, in the order the menu lists them; the first is the default. */
export const looks: Readonly<Record<LookName, Look>> = { hologram, blend, rally, green };

export const lookNames = Object.keys(looks) as LookName[];
export const defaultLook: LookName = "hologram";

/** The look of that name, if there is one. */
export function readLook(name: unknown): LookName | undefined
{
    return lookNames.find(look => look === name);
}

/** A name as a look writes it: all in capitals, or with one in front. */
export function worded({ capitals }: Look, text: string): string
{
    return capitals ? text.toUpperCase() : text.charAt(0).toUpperCase() + text.slice(1);
}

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
