import type { Steering } from "./flight.ts";

// The pilot's control settings, remembered in the browser. A browser that keeps nothing (some do for
// a page opened from a file) just starts with the defaults each time.

/** What the pilot can set and the game remembers. */
export interface Preferences {
    /** Whether pushing the stick up, forward or the up key puts the nose down, as in a plane. */
    planePitch: boolean;
    steering: Steering;
}

const storageKey = "farfall.controls";

/** The remembered settings, or the defaults for what isn't. */
export function loadPreferences(): Preferences
{
    let stored: Partial<Record<keyof Preferences, unknown>> = {};
    try {stored = (JSON.parse(localStorage.getItem(storageKey) ?? "null") ?? {}) as typeof stored;}
    catch { /* Unreadable: the defaults do. */ }
    return { planePitch: stored.planePitch !== false, steering: stored.steering === "classic" ? "classic" : "plane" };
}

/** Remembers the settings for the next visit. */
export function savePreferences(preferences: Preferences): void
{
    try {localStorage.setItem(storageKey, JSON.stringify(preferences));}
    catch { /* They still hold until the page closes. */ }
}
