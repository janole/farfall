// The switches that turn whole features on or off, one per feature. The page's `features`
// parameter overrides them for comparisons: a comma-separated list of names, each turning its
// feature on, or off with a leading minus (`?features=-livelyFollow`). Outside a browser, as in
// the Node tests, the defaults hold.

/** Every feature's switch and its default. */
export interface Features {
    /** Following looks piloted (a wandering station, an overshooting approach, a lag into turns) rather than an exact hold. */
    livelyFollow: boolean;
}

const defaults: Features = { livelyFollow: true };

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
