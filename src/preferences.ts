import type { Steering } from "./flight.ts";
import type { HudMode } from "./hud-modes.ts";
import { readHudMode } from "./hud-modes.ts";
import { defaultLook, readLook } from "./looks.ts";
import type { LookName } from "./palette.ts";

// The player's settings, remembered in the browser. A browser that keeps nothing (some do for
// a page opened from a file) just starts with the defaults each time. `?hud=`, `?hudsize=` (in
// percent), `?look=` and `?pixels=` in the page's address override four of them for one visit and
// are never saved.

/** What the player can set and the game remembers. */
export interface Preferences {
    /** Whether pushing the stick up, forward or the up key puts the nose down, as in a plane. */
    planePitch: boolean;
    steering: Steering;
    hud: HudMode;
    /** How large the HUD's instruments are, in percent of their own size. */
    hudSize: number;
    /** Whether the full HUD shows a map of the ground while flying low. */
    map: boolean;
    /** The look the HUD and the menu wear. */
    look: LookName;
    pixels: Pixels;
}

/** The picture's resolution: the most device pixels per CSS pixel, all there are, or what the machine keeps up with. */
export type Pixels = "auto" | "full" | number;

/** The limits on resolution that can be set. */
export const pixelsRange = { min: 0.5, max: 2 } as const;

/** The sizes the HUD can be set to, in percent; any larger and the scanner meets the flight's state above it. */
export const hudSizeRange = { min: 80, max: 110 } as const;
const defaultHudSize = 100;

// Older than the HUD and picture settings; another name would forget what players have set.
const storageKey = "farfall.controls";

function within(value: unknown, { min, max }: { min: number; max: number }): number | undefined
{
    return typeof value === "number" && value >= min && value <= max ? value : undefined;
}

function readPixels(value: unknown): Pixels | undefined
{
    return value === "auto" || value === "full" ? value : within(value, pixelsRange);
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
        hudSize: within(stored.hudSize, hudSizeRange) ?? defaultHudSize,
        map: stored.map !== false,
        look: readLook(stored.look) ?? defaultLook,
        // Before there was "auto", 2 was stored for everyone who had set no limit.
        pixels: stored.pixels === pixelsRange.max ? "auto" : readPixels(stored.pixels) ?? "auto",
    };
}

/** What the page's address sets for this visit. */
export function readVisit(search: string): Partial<Pick<Preferences, "hud" | "hudSize" | "look" | "pixels">>
{
    const query = new URLSearchParams(search);
    const hud = readHudMode(query.get("hud"));
    const hudSize = within(Number(query.get("hudsize")), hudSizeRange);
    const look = readLook(query.get("look"));
    const asked = query.get("pixels");
    const pixels = readPixels(asked) ?? readPixels(Number(asked));
    return { ...hud && { hud }, ...hudSize && { hudSize }, ...look && { look }, ...pixels && { pixels } };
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
