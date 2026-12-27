import { features } from "./features.ts";
import type { Steering } from "./flight.ts";
import type { HudMode } from "./hud-modes.ts";
import { hudModes, readHudMode } from "./hud-modes.ts";
import { defaultLook, lookNames, looks, readLook } from "./looks.ts";
import type { LookName } from "./palette.ts";
import type { Pixels } from "./preferences.ts";
import { hudSizeRange } from "./preferences.ts";
import type { Row } from "./stillpine/menu-rows.ts";
import { button, choiceRow, element, sliderRow, switchRow } from "./stillpine/menu-rows.ts";
import type { ViewMode } from "./view.ts";

// The menu's Settings: tabs of rows, each changing the waiting game at once. It keeps no values of
// its own: the game hands in how to read and change each setting, and the keys for the same
// settings use the same functions. A new setting is one more row in the list below.

/** One setting of the running game. */
export interface Setting<Value, Done = void> {
    get: () => Value;
    set: (value: Value) => Done;
}

/** Every setting the menu offers. */
export interface GameSettings {
    planePitch: Setting<boolean>;
    steering: Setting<Steering>;
    view: Setting<ViewMode>;
    /** The look the HUD and this menu wear; setting it is done once its typeface is in. */
    look: Setting<LookName, Promise<void>>;
    hud: Setting<HudMode>;
    /** The instruments' size in percent. */
    hudSize: Setting<number>;
    /** Whether the full HUD shows the ground map. */
    map: Setting<boolean>;
    /** The sun's angle from overhead at the home planet's north pole, in degrees. */
    sun: Setting<number>;
    pixels: Setting<Pixels>;
}

const always = (): boolean => true;
/** The resolutions offered, by the option's name; the numbers are device pixels per CSS pixel. */
const resolutions = { auto: "auto", full: "full", medium: 1.5, low: 1 } as const satisfies Record<string, Pixels>;
type ResolutionName = keyof typeof resolutions;
const resolutionNames = Object.keys(resolutions) as ResolutionName[];

function note(text: string): HTMLElement
{
    return element("p", "note", [text]);
}

/** Builds the page; `refresh` shows the values again after the game or a key changed them. */
export function createSettingsPanel({ planePitch, steering, view, look, hud, hudSize, map, sun, pixels }: GameSettings): { panel: HTMLElement; refresh: () => void }
{
    const pages: Record<string, (Row | HTMLElement)[]> = {
        Flying: [
            choiceRow({
                name: "pitch", title: "Pitch", options: [["plane", "Plane: up dives"], ["direct", "Direct: up climbs"]],
                get: () => planePitch.get() ? "plane" : "direct",
                set: value => { planePitch.set(value === "plane"); },
            }),
            choiceRow({
                name: "steering", title: "Steering", options: [["plane", "Plane: always banks"], ["classic", "Classic: only in air"]],
                get: steering.get,
                set: value => { steering.set(value === "classic" ? "classic" : "plane"); },
            }),
            choiceRow({
                name: "view", title: "View", options: [["chase", "Chase"], ["cockpit", "Cockpit"]],
                get: view.get,
                set: value => { view.set(value === "cockpit" ? "cockpit" : "chase"); },
                picture: always,
            }),
        ],
        HUD: [
            choiceRow({
                name: "look", title: "Look", options: lookNames.map(name => [name, looks[name].title] as const),
                get: look.get,
                set: value => look.set(readLook(value) ?? defaultLook),
                picture: always,
            }),
            choiceRow({
                name: "hud", title: "Show", options: hudModes.map(mode => [mode, mode.charAt(0).toUpperCase() + mode.slice(1)] as const),
                get: hud.get,
                set: value => { hud.set(readHudMode(value) ?? "full"); },
                picture: always,
            }),
            sliderRow({ name: "hudsize", title: "Size", ...hudSizeRange, step: 5, text: value => `${value.toFixed(0)} %`, ...hudSize, picture: (): boolean => hud.get() !== "off" }),
            ...features.groundMap ? [switchRow({ name: "map", title: "Map", ...map, picture: (): boolean => hud.get() === "full" })] : [],
        ],
        Picture: [
            sliderRow({ name: "sun", title: "Sun's angle", min: 0, max: 355, step: 5, text: value => `${value.toFixed(0)}°`, ...sun, picture: always }),
            note("At Home's north pole: 0° noon, 90° sunset, 180° midnight."),
            choiceRow({
                name: "pixels", title: "Resolution", options: resolutionNames.map(name => [name, name.charAt(0).toUpperCase() + name.slice(1)] as const),
                get: () => resolutionNames.find(name => resolutions[name] === pixels.get()) ?? "",
                set: value => { pixels.set(resolutions[value as ResolutionName]); },
                picture: always,
            }),
            note("Auto keeps the game smooth: slow frames lower the picture's resolution. The HUD stays sharp."),
        ],
    };

    const rows: Row[] = [];
    const sheets = Object.entries(pages).map(([title, content], i) =>
    {
        const tab = button(title);
        tab.id = `settings-tab-${String(i)}`;
        tab.role = "tab";
        const sheet = element("div", "sheet", content.map(item =>
        {
            if (item instanceof HTMLElement) {return item;}
            rows.push(item);
            return item.element;
        }));
        sheet.id = `settings-sheet-${String(i)}`;
        sheet.role = "tabpanel";
        sheet.setAttribute("aria-labelledby", tab.id);
        tab.setAttribute("aria-controls", sheet.id);
        return { tab, sheet };
    });
    const pick = (chosen: HTMLElement | undefined): void =>
    {
        for (const { tab, sheet } of sheets)
        {
            const here = tab === chosen;
            tab.ariaSelected = String(here);
            // One stop for Tab; the arrow keys move along the tabs.
            tab.tabIndex = here ? 0 : -1;
            sheet.hidden = !here;
        }
    };
    for (const { tab } of sheets) {tab.addEventListener("click", () => { pick(tab); });}
    pick(sheets[0]?.tab);
    const tabs = element("div", "tabs", sheets.map(({ tab }) => tab));
    tabs.role = "tablist";
    tabs.ariaLabel = "Settings";

    const refresh = (): void =>
    {
        for (const row of rows) {row.refresh();}
    };
    const panel = element("div", "settings", [element("header", "", [element("h2", "", ["Settings"])]), tabs, ...sheets.map(({ sheet }) => sheet)]);
    return { panel, refresh };
}
