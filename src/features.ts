// The switches that turn whole features on or off, one per feature. The page's `features`
// parameter overrides them for comparisons: a comma-separated list of names, each turning its
// feature on, or off with a leading minus (`?features=-livelyFollow`). Outside a browser, as in
// the Node tests, the defaults hold.

/** Every feature's switch and its default. */
export interface Features {
    /** Following looks piloted (a wandering station, an overshooting approach, a lag into turns) rather than an exact hold. */
    livelyFollow: boolean;
    /** Z switches to the combat drive: a speed cap, a boost and per-axis thrusters (src/drive.ts). Off, the cruise drive always flies. */
    combatDrive: boolean;
    /** The combat HUD: the 3D scanner, own shields, hull and heat, the lock's bars and the lead indicator (src/hud-scanner.ts, src/hud-status.ts, src/hud-lead.ts). */
    combatHud: boolean;
    /** Settlements on the planets (src/settlements/); so far their site map, its debug overlay and their lights at night. */
    settlements: boolean;
}

const defaults: Features = { livelyFollow: true, combatDrive: true, combatHud: true, settlements: true };

function fromPage(): Features
{
    const chosen = { ...defaults };
    const search = (globalThis as { location?: { search?: string } }).location?.search ?? "";
    for (const entry of (new URLSearchParams(search).get("features") ?? "").split(","))
    {
        const name = entry.trim().replace(/^-/, "");
        if (name in chosen) {chosen[name as keyof Features] = !entry.trim().startsWith("-");}
    }
    return chosen;
}

/** The switches in force; tests may flip them. */
export const features: Features = fromPage();
