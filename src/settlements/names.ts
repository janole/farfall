import type { Terrain } from "../terrain.ts";
import type { Layout, Plot, Point, Street } from "./layout.ts";
import { plotsOf } from "./layout.ts";
import type { Site, SiteKind, WorksKind } from "./sites.ts";
import { hashCell, isWorks, siteCells } from "./sites.ts";
import type { Speech } from "./speech.ts";
import { speeches } from "./speech.ts";

// What settlements, their landing pads, districts and streets are called, and who lives at their
// plots. Nothing is stored: a name follows from the planet's seed and the site's cell alone. No two
// sites near each other share one, without asking the neighbours: every cell of a window of the
// site map has a number of its own, and shuffling the numbers one to one onto the words a society
// can make keeps the names apart. Pure, so it runs in the worker and in Node.

/**
 * A name can come again only this many cells of its grid away: never for cities and towns, whose
 * grids are smaller, and more than 180 km away for hamlets and farms.
 */
const apart = 64;
/** What a site's landing pad is called after the site's name. */
const padWords: Record<SiteKind, string> = { city: "Port", town: "Field", hamlet: "Landing", farm: "Strip", outpost: "Dock", plant: "Yard", mine: "Dock", geothermal: "Pad" };
/** What works are called after their own word, so none shares its name with a settlement. */
const worksWords: Record<WorksKind, readonly string[]> = { plant: ["Refinery", "Foundry", "Plant", "Chemicals"], mine: ["Mine", "Diggings", "Deep", "Lode"], geothermal: ["Steamfield", "Geothermal", "Springs"] };
/** Into how many quarters round the centre a site's housing is divided; places without any are too small for districts. */
const quarters: Partial<Record<SiteKind, number>> = { city: 9, town: 4 };
/** The stretch of street that has one house number on each side, in metres. */
const frontage = 10;

/** Where somebody lives. */
export interface Household {
    resident: string;
    number: number;
    street: string;
    /** Null in places too small to have districts. */
    district: string | null;
    place: string;
}

/** Moves a number below `size` to another one below it, no two to the same, in an order of the key's own. */
export function shuffle(n: number, size: number, key: number): number
{
    const bits = Math.max(2, Math.ceil(Math.log2(size)));
    const mask = 2 ** bits - 1;
    const [a, b] = hashCell(key, size);
    let at = n;
    do
    {
        // Each step can be undone, so none brings two numbers together; those past the end go round again.
        for (const by of [a, b, a ^ b])
        {
            at = (Math.imul(at, by | 1) + (by >>> 7)) & mask;
            at ^= at >>> (bits >> 1);
        }
    }
    while (at >= size);
    return at;
}

function speechOf(terrain: Terrain, society: number): Speech
{
    const speech = speeches[terrain.kind][society];
    if (!speech) {throw new Error(`No speech for society ${String(society)} on a ${terrain.kind} planet.`);}
    return speech;
}

/** Words that begin like a rude one; an "a" after their vowel softens them, and as no society doubles its vowels the word stays the only one of its kind. */
const rude = /^(?:f[aiu]c?k|fag|fot|cun|coc?k|cum|cul|dic?k|nig|neg|peni|pus|put|naz|rap|tit|kik|kak|coon|hur|jud|jap|slu|smeg|pis|wank|twat|mong|gook|spic|anal|anu)/i;

/** How many different words a society can make with one of its lists of endings. */
export function wordCount({ starts, vowels, middles }: Speech, endings: readonly string[]): number
{
    return starts.length * vowels.length * middles.length * endings.length;
}

/** The word with a number, from 0 to `wordCount`. */
export function word({ starts, vowels, middles }: Speech, endings: readonly string[], n: number): string
{
    let rest = n;
    const [start = "", vowel = "", middle = "", ending = ""] = [starts, vowels, middles, endings].map(list =>
    {
        const part = list[rest % list.length];
        rest = Math.floor(rest / list.length);
        return part;
    });
    const plain = start + vowel + middle + ending;
    return rude.test(plain) ? start + vowel + "a" + middle + ending : plain;
}

/** The number of a site's cell among those that must have different names. */
function cellNumber(terrain: Terrain, { kind, face, across }: Site): number
{
    let before = 0;
    for (const { perFace, kinds } of siteCells(terrain.kind))
    {
        const wide = Math.min(perFace, apart);
        const [i, j] = [Math.floor(across[0] * perFace) % wide, Math.floor(across[1] * perFace) % wide];
        // Works have numbers of their own: the word after their name tells them from the settlements.
        if (kinds.includes(kind)) {return (isWorks(kind) ? 0 : before) + (face * wide + j) * wide + i;}
        before += 6 * wide * wide;
    }
    throw new Error(`No ${kind} on a ${terrain.kind} planet.`);
}

/** A site's name, in its society's speech. */
export function siteName(terrain: Terrain, site: Site): string
{
    const speech = speechOf(terrain, site.society);
    const count = wordCount(speech, speech.places);
    const { kind, society } = site;
    const own = word(speech, speech.places, shuffle(cellNumber(terrain, site), count, hashCell(terrain.seed, isWorks(kind) ? 0x3b : 0x4e, society)[0]));
    if (!isWorks(kind)) {return own;}
    const words = worksWords[kind];
    return `${own} ${words[site.id % words.length] ?? ""}`;
}

/** The name of a site's landing pad. */
export function padName(terrain: Terrain, site: Site): string
{
    return `${siteName(terrain, site)} ${padWords[site.kind]}`;
}

/** The name of a street by its line in the site's net; no two lines of a site share one. */
export function streetName(terrain: Terrain, site: Site, { line, main }: Pick<Street, "line" | "main">): string
{
    const speech = speechOf(terrain, site.society);
    const kinds = main ? speech.mainStreets : speech.sideStreets;
    const key = hashCell(site.id % 2 ** 31, 0x57)[0];
    // Short words are the first of the whole ones, without an ending.
    const short = wordCount(speech, [""]);
    const n = shuffle(line, short, key);
    const pattern = kinds[hashCell(key, line)[0] % kinds.length] ?? "*";
    return pattern.replace("*", () => word(speech, [""], n)).replace("@", () => word(speech, speech.places, n + short * (hashCell(key, line)[1] % speech.places.length)));
}

/** The name of the district at a place in a site, or null where it is too small to have any. */
export function districtName(terrain: Terrain, site: Site, use: Plot["use"], [x, y]: Point): string | null
{
    const parts = quarters[site.kind];
    if (!parts) {return null;}
    if (use === "centre") {return `${siteName(terrain, site)} Centre`;}
    if (use === "industry") {return `${siteName(terrain, site)} Works`;}
    const speech = speechOf(terrain, site.society);
    const quarter = Math.floor((Math.atan2(y, x) / (2 * Math.PI) + 0.5) * parts) % parts;
    return word(speech, speech.places, shuffle(quarter, wordCount(speech, speech.places), hashCell(site.id % 2 ** 31, 0xd1)[0]));
}

/** The street a plot stands on and its number there, odd on one side and even on the other; numbers count from where the street's line starts. */
function frontOf(streets: readonly Street[], starts: ReadonlyMap<number, number>, { corners: [a, b] }: Plot): { street: Street; number: number } | null
{
    const [x, y] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    let front: { street: Street; number: number } | null = null;
    let least = Infinity;
    for (const street of streets)
    {
        const { from, to, along, line } = street;
        const [dx, dy, px, py] = [to[0] - from[0], to[1] - from[1], x - from[0], y - from[1]];
        const length = Math.hypot(dx, dy);
        const t = Math.min(1, Math.max(0, (px * dx + py * dy) / (length * length)));
        const away = Math.hypot(px - t * dx, py - t * dy);
        if (away >= least) {continue;}
        least = away;
        front = { street, number: 2 * Math.floor((along - (starts.get(line) ?? 0) + t * length) / frontage) + (dx * py - dy * px > 0 ? 1 : 2) };
    }
    return front;
}

/** Up to a number of a site's households, scattered over it, always the same ones first; none where nobody lives any more. */
export function householdsOf(terrain: Terrain, site: Site, layout: Layout, most: number): Household[]
{
    if (site.state === "abandoned") {return [];}
    const speech = speechOf(terrain, site.society);
    const homes = layout.blocks.filter(({ use }) => use === "housing" || use === "centre").flatMap(block => plotsOf(layout, block));
    const place = siteName(terrain, site);
    const starts = new Map<number, number>();
    for (const { line, along } of layout.streets) {starts.set(line, Math.min(along, starts.get(line) ?? Infinity));}
    return Array.from({ length: Math.min(most, homes.length) }, (_, n) => shuffle(n, homes.length, site.id % 2 ** 31)).flatMap((n): Household[] =>
    {
        const plot = homes[n];
        const front = plot && frontOf(layout.streets, starts, plot);
        if (!front) {return [];}
        const [given, family] = hashCell(site.id % 2 ** 31, 0xfa, n);
        const name = (endings: readonly string[], hash: number): string => word(speech, endings, hash % wordCount(speech, endings));
        return [{
            resident: `${name(speech.given, given)} ${name(speech.family, family)}`,
            number: front.number,
            street: streetName(terrain, site, front.street),
            district: districtName(terrain, site, plot.use, plot.corners[2]),
            place,
        }];
    });
}
