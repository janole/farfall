// The switches that turn whole features on or off, one per feature. The page's `features`
// parameter overrides them for comparisons: a comma-separated list of names, each turning its
// feature on, or off with a leading minus (`?features=-livelyFollow`). Outside a browser, as in
// the Node tests, the defaults hold. A worker can't see the page's address, so whoever starts one
// that reads the switches passes the address's query on as its name.

/** Every feature's switch and its default. */
export interface Features {
    /** The clouds and their shadow on the ground (src/cloud-layer.ts and what it chooses). */
    clouds: boolean;
    /** Soft halos round bright light (src/bloom.ts). */
    bloom: boolean;
    /** Following looks piloted (a wandering station, an overshooting approach, a lag into turns) rather than an exact hold. */
    livelyFollow: boolean;
    /** Z switches to the combat drive: a speed cap, a boost and per-axis thrusters (src/drive.ts). Off, the cruise drive always flies. */
    combatDrive: boolean;
    /** The combat HUD: the 3D scanner, own shields, hull and heat, the lock's bars and the lead indicator (src/hud-scanner.ts, src/hud-status.ts, src/hud-lead.ts). */
    combatHud: boolean;
    /** Weapons, shields and hulls that take damage, collisions and what destroys a ship (src/combat/); needs `combatDrive`. Off, nothing can be hurt. */
    combat: boolean;
    /** Pirates and patrols that fight round the planets (src/opponents/); needs `combat`. */
    opponents: boolean;
    /** Shuttles that come down to the works' landing pads and leave again (src/shuttles.ts); needs `industry` and `landingPads`. */
    shuttles: boolean;
    /** The keys that help right now, under the Menu button (src/prompts.ts, src/prompt-list.ts). */
    keyPrompts: boolean;
    /** Settlements on the planets (src/settlements/); their site map, its debug overlay, their levelled ground and their lights at night. */
    settlements: boolean;
    /** The settlements' roads, their beds and their streets (src/settlements/road-net.ts, src/settlements/layout.ts, src/settlements/ground-cover.ts); needs `settlements`. */
    roads: boolean;
    /** The settlements' names on the HUD and the scanner (src/settlements/places.ts, src/hud-places.ts); needs `settlements`. */
    placeNames: boolean;
    /** The map of the ground round the ship on the full HUD while it flies low (src/ground-map.ts, src/hud-map.ts). */
    groundMap: boolean;
    /** The map of the surroundings in the pause menu (src/menu-map.ts). */
    menuMap: boolean;
    /** The settlements' landing pads (src/settlements/pads.ts, src/settlements/landing-pads.ts): their level ground, their lights and the delivery made by landing on one; needs `roads`. */
    landingPads: boolean;
    /** Industrial plants, mines and geothermal plants (src/industry/): sites of their own on the site map with everything built on them; needs `roads`. */
    industry: boolean;
    /** Rocks and whatever else lies about on the planets (src/scatter/). */
    scatter: boolean;
    /** Trees, the forest floor and its undergrowth (src/scatter/trees.ts, src/scatter/undergrowth.ts, src/forest-floor.ts); needs `scatter`. */
    forests: boolean;
    /** Rock types that colour soil, rock and sand from country to country, and surface types by slope and wetness: scree, mud, clay, cracked earth, rippled sand (src/soil-types.ts). */
    soilTypes: boolean;
    /** The grain of the ground and of boulders from scans of turf, soil, gravel, rock, sand and others (src/soil.ts). */
    scannedSoil: boolean;
    /** Snow on high mountains from a line of cold upwards, thick in hollows and thin on steep slopes, instead of a pale tint. */
    snowyPeaks: boolean;
    /** Lakes and seas with moving waves, see-through shallows and the sky's own light in them (src/water.ts). Off, water is tinted by its depth alone. */
    livingWater: boolean;
    /** The worlds beyond the desert planet: ice, volcanic and ocean ones and a ringed gas giant with two moons (src/system.ts, src/giant.ts, src/ash.ts). */
    outerWorlds: boolean;
    /** Shadows on the ground near the camera (src/shadows.ts), cast by what `scatter` and `industry` put there. */
    groundShadows: boolean;
    /** Getting out of the landed ship and walking (src/walking/); a trial. */
    onFoot: boolean;
}

const defaults: Features = { clouds: true, bloom: true, livelyFollow: true, combatDrive: true, combatHud: true, combat: true, opponents: true, shuttles: true, keyPrompts: true, settlements: true, roads: true, placeNames: true, groundMap: true, menuMap: true, landingPads: true, industry: true, scatter: true, forests: true, soilTypes: true, scannedSoil: true, snowyPeaks: true, livingWater: true, outerWorlds: true, groundShadows: true, onFoot: false };

function fromPage(): Features
{
    const chosen = { ...defaults };
    const { document, location, name = "" } = globalThis as { document?: unknown; location?: { search: string }; name?: string };
    const search = document ? location?.search ?? "" : name;
    for (const entry of (new URLSearchParams(search).get("features") ?? "").split(","))
    {
        const feature = entry.trim().replace(/^-/, "");
        if (feature in chosen) {chosen[feature as keyof Features] = !entry.trim().startsWith("-");}
    }
    return chosen;
}

/** The switches in force; tests may flip them. */
export const features: Features = fromPage();
