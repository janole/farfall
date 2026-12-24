import type { Steering } from "./flight.ts";
import type { HudMode } from "./hud-modes.ts";
import { readHudMode } from "./hud-modes.ts";

// The player's settings, remembered in the browser. A browser that keeps nothing (some do for
// a page opened from a file) just starts with the defaults each time. `?hud=` and `?pixels=` in the
// page's address override two of them for one visit and are never saved.

/** What the player can set and the game remembers. */
export interface Preferences {
    /** Whether pushing the stick up, forward or the up key puts the nose down, as in a plane. */
    planePitch: boolean;
    steering: Steering;
    hud: HudMode;
    /** The most device pixels the picture is drawn with per CSS pixel. */
    pixels: number;
}

/** The limits on resolution that can be set; the highest is the game's own, so it limits nothing further. */
export const pixelsRange = { min: 0.5, max: 2 } as const;
/** The limit the menu's switch sets. */
export const limitedPixels = 1.5;

// Older than the HUD and picture settings; another name would forget what players have set.
const storageKey = "farfall.controls";

function readPixels(value: unknown): number | undefined
{
    return typeof value === "number" && value >= pixelsRange.min && value <= pixelsRange.max ? value : undefined;
}

/** The settings in a stored text, with the defaults for whatever is missing or broken. */
export function readPreferences(text: string | null): Preferences
{
    let stored: Partial<Record<keyof Preferences, unknown>> = {};
    try {stored = (JSON.parse(text ?? "null") ?? {}) as typeof stored;}
    catch { /* Unreadable: the defaults do. */ }
    return {
        planePitch: stored.planePitch !== false,
        steering: stored.steering === "classic" ? "classic" : "plane",
        hud: readHudMode(stored.hud) ?? "full",
        pixels: readPixels(stored.pixels) ?? pixelsRange.max,
    };
}

/** What the page's address sets for this visit. */
export function readVisit(search: string): Partial<Pick<Preferences, "hud" | "pixels">>
{
    const query = new URLSearchParams(search);
    const [hud, pixels] = [readHudMode(query.get("hud")), readPixels(Number(query.get("pixels")))];
    return { ...hud && { hud }, ...pixels && { pixels } };
}

/** The remembered settings, or the defaults for what isn't. */
export function loadPreferences(): Preferences
{
    let text: string | null = null;
    try {text = localStorage.getItem(storageKey);}
    catch { /* Not allowed to look: the defaults do. */ }
    return readPreferences(text);
}

/** Remembers the settings for the next visit. */
export function savePreferences(preferences: Preferences): void
{
    try {localStorage.setItem(storageKey, JSON.stringify(preferences));}
    catch { /* They still hold until the page closes. */ }
}
