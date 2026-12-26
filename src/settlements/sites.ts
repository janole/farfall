import { features } from "../features.ts";
import type { GroundSquare } from "../groundwork.ts";
import type { SurfaceKind, Terrain } from "../terrain.ts";
import { faceCount, faceDirection, heightAt, random } from "../terrain.ts";
import type { WorldVec } from "../world.ts";
import type { Direction, Reach } from "./habitability.ts";
import { habitability, isCold, workability } from "./habitability.ts";

// Where a planet's settlements are. Nothing is stored: each cube face is cut into grids of cells, a
// coarse one for cities, a finer one for towns and a fine one for hamlets and farms, and each cell
// holds at most one site, which follows from the planet's seed and the cell alone. A cell looks at
// a few random spots, takes the best by the habitability field and keeps it by how good it is.
// Bigger sites then push smaller ones out of their way. A cell depends only on the cells around it
// and above it, so any part of the planet can be asked for its sites without the rest, in any order.
//
// Cells are dyadic fractions of a face, like the terrain's patches, so a site lies in exactly one
// patch of each level. Pure, so it runs in the worker and in Node.

/** Where people work rather than live: a plant, a desert planet's mine, or a geothermal plant in cold country and among the lava. */
export type WorksKind = "plant" | "mine" | "geothermal";
/** What a site is, biggest first and then the works; the barest worlds have only outposts. */
export type SiteKind = "city" | "town" | "hamlet" | "farm" | "outpost" | WorksKind;
/** Whether people live there, have left, or everything runs and nobody answers. */
export type SiteState = "lived" | "abandoned" | "silent";

const worksKinds: ReadonlySet<SiteKind> = new Set<SiteKind>(["plant", "mine", "geothermal"]);

/** Whether a kind of site is one of the works, which src/industry/ builds. */
export function isWorks(kind: SiteKind): kind is WorksKind
{
    return worksKinds.has(kind);
}

/** One settlement. */
export interface Site {
    /** The hash of its planet's seed and its cell: the same on every machine and visit, whole and below 2^53. */
    id: number;
    kind: SiteKind;
    /** Its middle on the ground, relative to the planet's centre, in metres. */
    centre: WorldVec;
    /** How far it reaches from its middle, in metres. */
    radius: number;
    /** Which of the planet's societies it belongs to, from 0. */
    society: number;
    state: SiteState;
    /** Its cube face, and its place across the face, each from 0 to 1. */
    face: number;
    across: readonly [number, number];
    /** How good its spot is to live at, 0 to 1. */
    habitability: number;
}

/** One grid of cells and what it holds. */
interface Tier {
    /** Cells along a face's side, a power of two. */
    perFace: number;
    /** The kinds it holds: a random `minorShare` of its sites are the second, smaller one; works go by the climate instead, the second one where it is cold. */
    kinds: readonly [SiteKind] | readonly [major: SiteKind, minor: SiteKind];
    minorShare: number;
    /** Random spots a cell looks at. */
    spots: number;
    reach: Reach;
    /** The site's radius in metres, from the poorest and the best spot. */
    radius: readonly [number, number];
    /** A spot has to score this to hold a site at all. */
    least: number;
    /** The share of the best spots that hold a site; poorer ones fewer, in proportion. */
    share: number;
    /** A better spot in the same tier this near takes the site, as an angle on the planet; 0 for none. This is what leaves a handful of cities. */
    rivals: number;
}

/** How one kind of body is settled. */
interface Settling {
    /** Biggest sites first. */
    tiers: readonly Tier[];
    societies: number;
    /** The shares of abandoned and silent sites, in all but the cities: those are never abandoned. */
    abandoned: number;
    silent: number;
}

const cities: Tier = { perFace: 4, kinds: ["city"], minorShare: 0, spots: 16, reach: [2500, 6000, 15_000], radius: [2500, 6000], least: 0.5, share: Infinity, rivals: 0.7 };
const towns: Tier = { perFace: 32, kinds: ["town"], minorShare: 0, spots: 3, reach: [800, 2500, 7000], radius: [500, 1600], least: 0.12, share: 1, rivals: 0 };
const smallPlaces: Tier = { perFace: 256, kinds: ["hamlet", "farm"], minorShare: 0.6, spots: 1, reach: [200, 1000, 3000], radius: [120, 350], least: 0.08, share: 0.6, rivals: 0 };
const works: Tier = { perFace: 64, kinds: ["plant", "geothermal"], minorShare: 0, spots: 4, reach: [420, 1500, 5000], radius: [330, 470], least: 0.15, share: 0.75, rivals: 0 };
const outposts: Tier = { perFace: 16, kinds: ["outpost"], minorShare: 0, spots: 2, reach: [300, 1500, 5000], radius: [150, 500], least: 0.2, share: 0.1, rivals: 0 };

// The home system is at peace, the desert planet a mining world that has lost some of its towns,
// and the moon was hit hardest when the ships stopped coming. Further out there are only outposts,
// but for the ocean world's islands, which are settled as Home is.
const settling: Record<SurfaceKind, Settling> = {
    earth: { tiers: [cities, towns, smallPlaces], societies: 4, abandoned: 0.08, silent: 0.01 },
    desert: { tiers: [cities, { ...towns, share: 0.4 }, { ...smallPlaces, share: 0.3 }], societies: 3, abandoned: 0.18, silent: 0.02 },
    moon: { tiers: [outposts], societies: 2, abandoned: 0.3, silent: 0.04 },
    ice: { tiers: [{ ...outposts, share: 0.16 }], societies: 2, abandoned: 0.25, silent: 0.08 },
    volcanic: { tiers: [{ ...outposts, share: 0.2 }], societies: 2, abandoned: 0.15, silent: 0.05 },
    gas: { tiers: [], societies: 0, abandoned: 0, silent: 0 },
};

// The works come last, so the settlements are the same with and without them.
const worksOn: Partial<Record<SurfaceKind, Tier>> = { earth: works, desert: { ...works, kinds: ["mine"], share: 0.35 }, volcanic: { ...works, perFace: 32, kinds: ["geothermal"], share: 0.3 } };

function tiersOf(kind: SurfaceKind): readonly Tier[]
{
    const extra = features.industry && features.roads ? worksOn[kind] : undefined;
    return extra ? [...settling[kind].tiers, extra] : settling[kind].tiers;
}

/** The grids a kind of body's sites lie in, biggest sites first and the works last: the cells along a face's side, the kinds they hold and the largest radius of those in metres. */
export function siteCells(kind: SurfaceKind): readonly { perFace: number; kinds: readonly SiteKind[]; largest: number }[]
{
    return tiersOf(kind).map(({ perFace, kinds, radius }) => ({ perFace, kinds, largest: radius[1] }));
}

/** The smallest kind of site a query for a whole planet should ask for. */
export function smallestAfar(kind: SurfaceKind): SiteKind
{
    return kind === "earth" || kind === "desert" ? "town" : "outpost";
}

/** A site's spot stays this share of its cell away from the cell's edge, so sites of neighbouring cells never touch. */
export const inset = 0.15;
/** How much narrower than its mean width the narrowest cell of a grid is. */
const squeeze = 0.73;
/** How far from its middle a site may reach on a planet of a radius, in metres, and still end inside its own cell. */
export function siteRoom(radius: number, perFace: number): number
{
    return Math.PI / 2 * radius / perFace * inset * squeeze;
}

/** A bigger site keeps smaller ones out to this many of its own radii, plus this many of theirs. */
const pushes = { bigger: 2, smaller: 4 } as const;
/** Cells kept worked out per tier. */
const cellsKept = 65_536;

/** A planet's settlements, answered for any part of it. */
export interface SiteMap {
    /**
     * The sites whose middle is within a distance of a position, measured along the ground at the
     * planet's radius; the position is relative to the planet's centre, at any height. `smallest`
     * leaves out the tiers below that kind's, which a query for a large area should.
     */
    sitesNear: (position: WorldVec, distance: number, smallest?: SiteKind) => Site[];
    /** The sites with one of some ids among those near a position; quick far out as well, since no other site is worked out. */
    sitesWithIds: (position: WorldVec, distance: number, ids: ReadonlySet<number>) => Site[];
    /** The sites whose middle is in a patch, its lower edges included. */
    sitesInPatch: (patch: GroundSquare, smallest?: SiteKind) => Site[];
    /** The site of one cell of a grid, in `siteCells`' order, or null. */
    siteInCell: (tier: number, face: number, i: number, j: number) => Site | null;
}

/** Mixes a cell into two 32-bit hashes, by the finaliser of MurmurHash3 over each number in turn. */
export function hashCell(seed: number, ...cell: readonly number[]): [number, number]
{
    const mix = (state: number): number =>
    {
        for (const n of cell)
        {
            state = Math.imul(state ^ n, 0x85_eb_ca_6b);
            state = Math.imul(state ^ (state >>> 13), 0xc2_b2_ae_35);
            state ^= state >>> 16;
        }
        return state >>> 0;
    };
    return [mix(seed ^ 0x9e_37_79_b9), mix(seed ^ 0x5b_d1_e9_95)];
}

/** The id of the site a cell can hold; tiers count from a body's biggest. */
export function siteId(seed: number, tier: number, face: number, i: number, j: number): number
{
    const [high, low] = hashCell(seed, tier, face, i, j);
    return (high >>> 11) * 2 ** 32 + low;
}

function directionAt(face: number, s: number, t: number): Direction
{
    const [x = 0, y = 0, z = 0] = faceDirection(face, 2 * s - 1, 2 * t - 1, [0, 0, 0]);
    return [x, y, z];
}

/** The unit direction of a position from the planet's centre. */
export function unit({ x, y, z }: WorldVec): Direction
{
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length];
}

/** The angle between two unit directions, exact for small ones too. */
export function angleBetween(a: Direction, b: Direction): number
{
    return 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2));
}

/** A square of a face, `size` its side as a share of the face's, with a cap round it on the unit sphere. */
interface Square {
    face: number;
    s: number;
    t: number;
    size: number;
    middle: Direction;
    /** The cap's angle, a little generous. */
    angle: number;
}

function square(face: number, s: number, t: number, size: number): Square
{
    const middle = directionAt(face, s + size / 2, t + size / 2);
    let angle = 0;
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {angle = Math.max(angle, angleBetween(middle, directionAt(face, s + a * size, t + b * size)));}
    return { face, s, t, size, middle, angle: angle * 1.05 };
}

// The squares every search starts from, the same on every planet: each face cut into the cities' cells.
const starts: Square[] = [];
for (let face = 0; face < faceCount; face++)
{
    for (let k = 0; k < 16; k++) {starts.push(square(face, k % 4 / 4, Math.floor(k / 4) / 4, 1 / 4));}
}

/** Makes a planet's site map; sites are worked out as they are asked for and kept for a while. */
export function makeSiteMap(planet: Terrain): SiteMap
{
    // Sites are chosen by the natural ground: what they level there follows from them.
    const terrain: Terrain = { ...planet, groundwork: null };
    const { societies, abandoned, silent } = settling[terrain.kind];
    const tiers = tiersOf(terrain.kind);
    const seats = societySeats(terrain.seed, societies);
    // Each tier's cells by index: the best spot before other sites have their say, and the site that is left.
    const candidates = tiers.map(() => new Map<number, Site | null>());
    const settled = tiers.map(() => new Map<number, Site | null>());

    function remember(cells: Map<number, Site | null>[], work: (tier: number, face: number, i: number, j: number) => Site | null): typeof work
    {
        return (tier, face, i, j) =>
        {
            const kept = cells[tier] as Map<number, Site | null>;
            const { perFace } = tiers[tier] as Tier;
            const key = (face * perFace + j) * perFace + i;
            let site = kept.get(key);
            if (site !== undefined) {return site;}
            site = work(tier, face, i, j);
            if (kept.size >= cellsKept) {kept.clear();}
            kept.set(key, site);
            return site;
        };
    }

    const candidateIn = remember(candidates, (tier, face, i, j) =>
    {
        const { perFace, kinds, minorShare, spots, reach, radius, least, share } = tiers[tier] as Tier;
        const next = random(hashCell(terrain.seed, tier, face, i, j)[0]);
        const [keep, minor, size, fate] = [next(), next(), next(), next()];
        const forWorks = isWorks(kinds[0]);
        const judge = forWorks ? workability : habitability;
        // No spot could be good enough, so none needs looking at.
        if (keep >= share) {return null;}
        let best = 0;
        let across: [number, number] = [0, 0];
        let direction: Direction = [0, 0, 1];
        for (let n = 0; n < spots; n++)
        {
            const place: [number, number] = [(i + inset + (1 - 2 * inset) * next()) / perFace, (j + inset + (1 - 2 * inset) * next()) / perFace];
            const at = directionAt(face, ...place);
            const score = judge(terrain, at, reach);
            if (score > best) {[best, across, direction] = [score, place, at];}
        }
        if (best < least || keep >= share * best) {return null;}

        const major = forWorks ? kinds.length === 1 || !isCold(terrain, direction) : minor >= minorShare;
        const [smallest, largest] = radius;
        const middle = (smallest + largest) / 2;
        const spread = 0.5 * best + 0.5 * size;
        const [low, high] = kinds.length === 1 || forWorks ? radius : major ? [middle, largest] : [smallest, middle];
        const lost = kinds[0] === "city" ? 0 : abandoned;
        const [x, y, z] = direction;
        const r = terrain.radius + heightAt(terrain, x, y, z, terrain.finestSpacing);
        return {
            id: siteId(terrain.seed, tier, face, i, j),
            kind: (major ? kinds[0] : kinds[1]) ?? kinds[0],
            centre: { x: x * r, y: y * r, z: z * r },
            radius: low + (high - low) * spread,
            society: nearest(seats, direction),
            state: fate < lost ? "abandoned" : fate < lost + silent ? "silent" : "lived",
            face,
            across,
            habitability: best,
        };
    });

    const siteIn = remember(settled, (tier, face, i, j) =>
    {
        const site = candidateIn(tier, face, i, j);
        if (!site) {return null;}
        const { rivals } = tiers[tier] as Tier;
        const at = unit(site.centre);
        if (rivals > 0 && search(tier, candidateIn, at, rivals * terrain.radius).some(other => beats(other, site))) {return null;}
        for (let above = 0; above < tier; above++)
        {
            const clear = (bigger: number): number => pushes.bigger * bigger + pushes.smaller * site.radius;
            const near = search(above, siteIn, at, clear((tiers[above] as Tier).radius[1]));
            if (near.some(other => angleBetween(at, unit(other.centre)) * terrain.radius < clear(other.radius))) {return null;}
        }
        return site;
    });

    // The sites of one tier within a distance, going down only the squares that reach into it.
    function search(tier: number, from: typeof siteIn, at: Direction, distance: number): Site[]
    {
        const { perFace } = tiers[tier] as Tier;
        const reach = distance / terrain.radius;
        const found: Site[] = [];
        const visit = (part: Square): void =>
        {
            if (angleBetween(at, part.middle) > reach + part.angle) {return;}
            const { face, s, t, size } = part;
            if (size * perFace <= 1)
            {
                const site = from(tier, face, Math.floor(s * perFace), Math.floor(t * perFace));
                if (site && angleBetween(at, unit(site.centre)) <= reach) {found.push(site);}
                return;
            }
            const half = size / 2;
            for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {visit(square(face, s + a * half, t + b * half, half));}
        };
        for (const start of starts) {visit(start);}
        return found;
    }

    // How many tiers a query goes through.
    function depth(smallest: SiteKind | undefined): number
    {
        const last = tiers.findIndex(({ kinds }) => kinds.some(kind => kind === smallest));
        return last < 0 ? tiers.length : last + 1;
    }

    return {
        sitesNear: (position, distance, smallest) =>
        {
            const at = unit(position);
            return tiers.slice(0, depth(smallest)).flatMap((_, tier) => search(tier, siteIn, at, distance));
        },
        sitesWithIds: (position, distance, ids) =>
        {
            const at = unit(position);
            const wanted: typeof siteIn = (tier, ...cell) => ids.has(siteId(terrain.seed, tier, ...cell)) ? siteIn(tier, ...cell) : null;
            return tiers.flatMap((_, tier) => search(tier, wanted, at, distance));
        },
        sitesInPatch: ({ face, level, x, y }, smallest) => tiers.slice(0, depth(smallest)).flatMap(({ perFace }, tier) =>
        {
            const found: Site[] = [];
            const patches = 2 ** level;
            const cells = perFace / patches;
            for (let j = Math.floor(y * cells); j < (y + 1) * cells; j++)
            {
                for (let i = Math.floor(x * cells); i < (x + 1) * cells; i++)
                {
                    const site = siteIn(tier, face, i, j);
                    if (site && Math.floor(site.across[0] * patches) === x && Math.floor(site.across[1] * patches) === y) {found.push(site);}
                }
            }
            return found;
        }),
        siteInCell: siteIn,
    };
}

// Whether a site takes its rival's place: the better spot does, and the id settles a tie.
function beats(site: Site, rival: Site): boolean
{
    return site.habitability > rival.habitability || site.habitability === rival.habitability && site.id > rival.id;
}

// Where each society began, as unit directions: a region is the ground nearest its seat. Each seat
// is the furthest of a few random spots from those before it, so no society is squeezed out.
function societySeats(seed: number, count: number): Direction[]
{
    const next = random(hashCell(seed, 0x50_c1)[0]);
    const seats: Direction[] = [];
    while (seats.length < count)
    {
        const spots = Array.from({ length: 8 }, (): Direction =>
        {
            const y = 2 * next() - 1;
            const [turn, across] = [2 * Math.PI * next(), Math.sqrt(1 - y * y)];
            return [across * Math.cos(turn), y, across * Math.sin(turn)];
        });
        const room = (spot: Direction): number => Math.min(Math.PI, ...seats.map(seat => angleBetween(seat, spot)));
        seats.push(spots.reduce((best, spot) => room(spot) > room(best) ? spot : best));
    }
    return seats;
}

function nearest(seats: readonly Direction[], direction: Direction): number
{
    const angles = seats.map(seat => angleBetween(seat, direction));
    return angles.indexOf(Math.min(...angles));
}
