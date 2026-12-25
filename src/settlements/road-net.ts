import type { Terrain } from "../terrain.ts";
import { faceDirection, heightAt, lakeDistance, random, riftAt, squareAt, surfaceAt } from "../terrain.ts";
import type { WorldVec } from "../world.ts";
import type { Direction } from "./habitability.ts";
import { easeGrade } from "./roadbed.ts";
import type { Site, SiteMap } from "./sites.ts";
import { angleBetween, hashCell, isWorks, smallestAfar, unit } from "./sites.ts";

// The roads between a planet's settlements. Each site is joined to its nearest larger neighbours:
// the big ones by highways, the small ones by lanes. A road takes the cheapest way by length and
// slope over a coarse lattice of spots, one to a cell of the cube faces, round water and steep
// ground. As all roads of an area share the lattice, those that go the same way share a road; a
// lane also favours the highways and ends at the first one it meets. A road follows from its two
// sites and the ground alone, so any part of the planet can be asked for its roads in any order.
// Pure, so it runs in the workers, on the main thread and in Node.

/** Highways join cities, towns and outposts, lanes the small places. */
export type RoadRank = "highway" | "lane";

/** Where a road runs, which is all a map needs: a third quicker to find than the whole road. */
export interface RoadLine {
    id: number;
    rank: RoadRank;
    /** Its line on the ground as unit directions, a few dozen metres apart, three numbers each (`roadPoint`); flat arrays, so another thread gets them quickly. */
    points: Float64Array;
    /** The lattice cells it runs through, in order. */
    cells: readonly number[];
}

/** One road, from a site to a larger one or to the highway it meets on the way. */
export interface Road extends RoadLine {
    /** The road's height above the planet's radius at each point, and the prepared ground's there. */
    heights: Float64Array;
    ground: Float64Array;
    /** The metres along it to each point. */
    along: Float64Array;
    /** The society of the site it starts from, and whether anyone lives at either end. */
    society: number;
    lived: boolean;
}

/** A road's point by its number. */
export function roadPoint({ points }: Pick<RoadLine, "points">, n: number): Direction
{
    return [points[3 * n] ?? 0, points[3 * n + 1] ?? 0, points[3 * n + 2] ?? 0];
}

/** The lattice's cells are about this wide, in metres. */
const cellWidth = 900;
/** How far a site looks for larger ones to join, in metres, by the rank of its road. */
const linkReach: Record<RoadRank, number> = { highway: 90_000, lane: 14_000 };
/** A big site joins a second larger one if it lies at least this angle from the first, as seen from the site. */
const secondLink = Math.PI / 3;
/** A road stays where the way by a point is at most this many times the straight one, plus some metres. */
const corridor = { stretch: 1.2, extra: 3500 } as const;
/** Slope at which a stretch costs twice its length, in metres per metre; it goes by the square. */
const dearSlope = 0.035;
/** The search leans this much towards the goal: a little dearer roads for far fewer spots looked at. */
const lean = 1.5;
/** A stretch of highway costs a lane this share of its length. */
const highwayShare = 0.4;
/** A cell this near water, in metres of height, or this near a lake, in its radii, takes no road. */
const dry = { height: 8, lake: 2 } as const;
/** The steepest a road climbs, in metres per metre. */
const steepest: Record<RoadRank, number> = { highway: 0.07, lane: 0.11 };
/** What a square turn on the lattice costs a route, in metres of level road; a hairpin costs four times as much. */
const dearTurn = 1500;
/** About how far apart a road's points are, in metres. */
const pointsApart = 75;
/** About the most a road cuts into the ground or stands above it, in metres: where that isn't enough it climbs more steeply. */
const deepest = 24;
/** A road's end is eased to the height it has to meet over this many metres. */
const easeIn = 400;
/** A road over an inlet stands this far above the sea, in metres. */
const causeway = 4;
/** The spacing the ground is sampled at along a road, in metres: too coarse to show roads themselves. */
export const roadSampling = 30;
/** Roads and spots kept worked out. */
const kept = { roads: 4096, spots: 200_000 } as const;

/** A planet's roads, answered for any part of it. */
export interface RoadNet {
    /** The roads that may come within a distance of a unit direction, in metres along the ground; `rank` leaves out the others. Always in the same order: lanes first, then by id. */
    roadsNear: (at: Direction, distance: number, rank?: RoadRank) => Road[];
    /** The same roads' lines alone. */
    linesNear: (at: Direction, distance: number, rank?: RoadRank) => RoadLine[];
}

/** Two sites a road may join, the smaller one first. */
interface Link {
    site: Site;
    larger: Site;
}

/** A road's line, and the highway it ends at, if any, with the cell they meet in. */
interface Traced extends RoadLine {
    joint: { cell: number; highway: Link } | null;
}

/** One spot of the lattice. */
interface Spot {
    cell: number;
    at: Direction;
    height: number;
    /** Whether a road may go there. */
    open: boolean;
}

// The lattice steps to the eight cells round one and the knight's moves, for smoother bearings.
const steps = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1], [2, 1], [1, 2], [-1, 2], [-2, 1], [-2, -1], [-1, -2], [1, -2], [2, -1]] as const;

/** Makes a planet's road network over its sites. `prepared` is its ground with the sites' land levelled but no roads. */
export function makeRoadNet(prepared: Terrain, map: SiteMap): RoadNet
{
    const natural: Terrain = { ...prepared, groundwork: null };
    const { radius, seed, seaLevel } = prepared;
    const level = Math.max(0, Math.round(Math.log2(Math.PI / 2 * radius / cellWidth)));
    const perFace = 2 ** level;
    const spacing = cellWidth / 2;
    const spots = new Map<number, Spot>();
    const lines = new Map<string, Traced | null>();
    const roads = new Map<string, Road | null>();
    const afar = smallestAfar(prepared.kind);
    const metres = (a: Direction, b: Direction): number => angleBetween(a, b) * radius;

    function spotIn(cell: number): Spot
    {
        const known = spots.get(cell);
        if (known) {return known;}
        const [face, j, i] = [Math.floor(cell / perFace / perFace), Math.floor(cell / perFace) % perFace, cell % perFace];
        const next = random(hashCell(seed, 0x20_ad, face, i, j)[0]);
        const [s, t] = [(i + 0.2 + 0.6 * next()) / perFace, (j + 0.2 + 0.6 * next()) / perFace];
        const [x = 0, y = 0, z = 0] = faceDirection(face, 2 * s - 1, 2 * t - 1, [0, 0, 0]);
        const { height, depth } = surfaceAt(natural, x, y, z, spacing);
        const open = depth < -dry.height && lakeDistance(natural, x, y, z) > dry.lake && (prepared.kind === "desert" || riftAt(natural, x, y, z) < 0.5);
        const spot = { cell, at: [x, y, z] as const, height, open };
        if (spots.size >= kept.spots) {spots.clear();}
        spots.set(cell, spot);
        return spot;
    }

    function cellAt([x, y, z]: Direction): number
    {
        const square = squareAt(x, y, z, level);
        return (square.face * perFace + square.y) * perFace + square.x;
    }

    function neighbour(cell: number, di: number, dj: number): number
    {
        const [face, j, i] = [Math.floor(cell / perFace / perFace), Math.floor(cell / perFace) % perFace + dj, cell % perFace + di];
        if (i >= 0 && j >= 0 && i < perFace && j < perFace) {return (face * perFace + j) * perFace + i;}
        // Past a face's edge the mapping runs on a little way onto the next face.
        const [x = 0, y = 0, z = 0] = faceDirection(face, 2 * (i + 0.5) / perFace - 1, 2 * (j + 0.5) / perFace - 1, [0, 0, 0]);
        return cellAt([x, y, z]);
    }

    // The cheapest way over the lattice from one place to another, or null: A* within the corridor.
    function route(from: Direction, to: Direction, highways: ReadonlySet<number>): number[] | null
    {
        const [start, goal] = [cellAt(from), cellAt(to)];
        const limit = corridor.stretch * metres(from, to) + corridor.extra;
        const least = lean * (highways.size > 0 ? highwayShare : 1);
        const cost = new Map<number, number>([[start, 0]]);
        const before = new Map<number, number>();
        const done = new Set<number>();
        const queue = new Queue();
        queue.push(start, 0);
        for (let cell = queue.pop(); cell !== null; cell = queue.pop())
        {
            if (cell === goal)
            {
                const way = [goal];
                for (let back = before.get(goal); back !== undefined; back = before.get(back)) {way.push(back);}
                return way.reverse();
            }
            if (done.has(cell)) {continue;}
            done.add(cell);
            const here = spotIn(cell);
            const spent = cost.get(cell) ?? 0;
            const last = before.get(cell);
            const came = last === undefined ? null : spotIn(last).at;
            for (const [di, dj] of steps)
            {
                const next = neighbour(cell, di, dj);
                if (done.has(next) || next === cell) {continue;}
                const there = spotIn(next);
                if (!there.open && next !== goal) {continue;}
                const left = metres(there.at, to);
                if (metres(from, there.at) + left > limit) {continue;}
                const length = metres(here.at, there.at);
                const slope = (there.height - here.height) / length / dearSlope;
                const share = highways.has(cell) && highways.has(next) ? highwayShare : 1;
                const total = spent + length * (1 + slope * slope) * share + (came ? dearTurn * turn(came, here.at, there.at) : 0);
                if (total >= (cost.get(next) ?? Infinity)) {continue;}
                cost.set(next, total);
                before.set(next, cell);
                queue.push(next, total + left * least);
            }
        }
        return null;
    }

    function rankOf(site: Site): RoadRank
    {
        return site.kind === "hamlet" || site.kind === "farm" || isWorks(site.kind) ? "lane" : "highway";
    }

    // The larger sites a site is joined to, nearest first. Works join any settlement, and none joins them.
    function linksOf(site: Site): Site[]
    {
        const rank = rankOf(site);
        const at = unit(site.centre);
        const larger = map.sitesNear(site.centre, linkReach[rank], rank === "highway" ? afar : undefined)
            .filter(other => !isWorks(other.kind) && (isWorks(site.kind) || other.radius > site.radius))
            .map(other => ({ other, away: metres(at, unit(other.centre)) }))
            .sort((a, b) => a.away - b.away || a.other.id - b.other.id);
        const nearest = larger[0]?.other;
        if (!nearest) {return [];}
        if (rank === "lane") {return [nearest];}
        const second = larger.find(({ other }) => bearing(site.centre, nearest.centre, other.centre) >= secondLink)?.other;
        return second ? [nearest, second] : [nearest];
    }

    // The highways whose cells a lane may follow or end at.
    function highwaysAlong(from: Direction, to: Direction): Map<number, Link>
    {
        const middle = unit({ x: from[0] + to[0], y: from[1] + to[1], z: from[2] + to[2] });
        const cells = new Map<number, Link>();
        for (const { link, road } of linksNear(middle, (corridor.stretch * metres(from, to) + corridor.extra) / 2 + 2 * cellWidth, "highway", lineBetween))
        {
            for (const cell of road.cells) {if (!cells.has(cell)) {cells.set(cell, link);}}
        }
        return cells;
    }

    // A road or its line by its link, worked out once.
    function once<T>(known: Map<string, T | null>, work: (link: Link) => T | null): (link: Link) => T | null
    {
        return link =>
        {
            const key = `${String(link.site.id)}/${String(link.larger.id)}`;
            let found = known.get(key);
            if (found === undefined)
            {
                found = work(link);
                if (known.size >= kept.roads) {known.clear();}
                known.set(key, found);
            }
            return found;
        };
    }
    const lineBetween = once(lines, trace);
    const roadBetween = once(roads, lay);

    function trace({ site, larger }: Link): Traced | null
    {
        const rank = rankOf(site);
        const [from, to] = [unit(site.centre), unit(larger.centre)];
        const highways = rank === "lane" ? highwaysAlong(from, to) : new Map<number, Link>();
        // A site's second highway leaves along the first as far as that suits it, rather than just beside it.
        const [nearest] = rank === "highway" ? linksOf(site) : [];
        const first = nearest && nearest !== larger ? lineBetween({ site, larger: nearest }) : null;
        const way = route(from, to, new Set(first?.cells ?? highways.keys()));
        if (!way) {return null;}
        const met = way.findIndex(cell => highways.has(cell));
        const cells = met < 0 ? way : way.slice(0, met + 1);
        // The cells the two sites lie in give way to the sites themselves.
        const clear = (cell: number): boolean => metres(spotIn(cell).at, from) > 0.8 * cellWidth && (met >= 0 || metres(spotIn(cell).at, to) > 0.8 * cellWidth);
        const cell = met < 0 ? undefined : cells.at(-1);
        const highway = cell === undefined ? undefined : highways.get(cell);
        const joint = cell === undefined || !highway ? null : { cell, highway };
        // Of places close together only the first is kept, or the curve through them would kink.
        const places = cells.filter(each => each !== joint?.cell && clear(each)).map(each => spotIn(each).at);
        const line = [from, ...places.filter((at, n) => n === 0 || metres(at, places[n - 1] as Direction) > 0.7 * cellWidth), joint ? spotIn(joint.cell).at : to];
        const points = Float64Array.from(curve(line, radius).flat());
        return alongLine(points).at(-1) as number < pointsApart ? null : { id: site.id + larger.id, rank, points, cells, joint };
    }

    // The metres along a line to each of its points.
    function alongLine(points: Float64Array): number[]
    {
        const along = [0];
        for (let n = 1; 3 * n < points.length; n++) {along.push((along[n - 1] ?? 0) + metres(roadPoint({ points }, n - 1), roadPoint({ points }, n)));}
        return along;
    }

    function lay(link: Link): Road | null
    {
        const line = lineBetween(link);
        if (!line) {return null;}
        const { id, rank, points, cells, joint } = line;
        const { site, larger } = link;
        const along = alongLine(points);
        const length = along.at(-1) ?? 0;
        const ground = along.map((_, n) => heightAt(prepared, ...roadPoint(line, n), roadSampling));
        const eased = easeGrade(ground.map(height => seaLevel === null ? height : Math.max(height, seaLevel + causeway)), length / (along.length - 1), steepest[rank])
            .map((height, n) => (ground[n] ?? 0) + deepest * Math.tanh((height - (ground[n] ?? 0)) / deepest));
        // Where the cut ends at its deepest the bed follows every bump of the ground, so it is evened out.
        for (let pass = 0; pass < 6; pass++) {even(eased);}
        // Both ends meet what is there: a site's level middle, or the highway at its own height.
        const highway = joint && roadBetween(joint.highway);
        const end = joint && highway ? highway.heights[nearestPoint(highway, spotIn(joint.cell).at)] : ground.at(-1);
        const [lift, drop] = [(ground[0] ?? 0) - (eased[0] ?? 0), (end ?? 0) - (eased.at(-1) ?? 0)];
        const fade = Math.min(easeIn, length / 2);
        const heights = eased.map((height, n) => height + lift * Math.max(0, 1 - (along[n] ?? 0) / fade) + drop * Math.max(0, 1 - (length - (along[n] ?? 0)) / fade));
        return { id, rank, points, heights: Float64Array.from(heights), ground: Float64Array.from(ground), along: Float64Array.from(along), society: site.society, lived: site.state !== "abandoned" || larger.state !== "abandoned", cells };
    }

    // What there is of the links of one rank that may come within a distance, by id.
    function linksNear<T extends RoadLine>(at: Direction, distance: number, rank: RoadRank, between: (link: Link) => T | null): { link: Link; road: T }[]
    {
        // A road's middle is no further from its start than half its corridor.
        const reach = distance + corridor.stretch * linkReach[rank] + corridor.extra;
        const starts = map.sitesNear(position(at), Math.min(reach, Math.PI * radius), rank === "highway" ? afar : undefined).filter(site => rankOf(site) === rank);
        const near: { link: Link; road: T }[] = [];
        for (const site of starts)
        {
            const from = unit(site.centre);
            for (const larger of linksOf(site))
            {
                const to = unit(larger.centre);
                if (metres(from, at) + metres(at, to) - 2 * distance > corridor.stretch * metres(from, to) + corridor.extra + 2 * cellWidth) {continue;}
                const road = between({ site, larger });
                if (road) {near.push({ link: { site, larger }, road });}
            }
        }
        return near.sort((a, b) => a.road.id - b.road.id);
    }

    function allNear<T extends RoadLine>(at: Direction, distance: number, rank: RoadRank | undefined, between: (link: Link) => T | null): T[]
    {
        return (["lane", "highway"] as const).filter(each => !rank || rank === each).flatMap(each => linksNear(at, distance, each, between)).map(({ road }) => road);
    }

    return {
        roadsNear: (at, distance, rank) => allNear(at, distance, rank, roadBetween),
        linesNear: (at, distance, rank) => allNear(at, distance, rank, lineBetween),
    };
}

function position([x, y, z]: Direction): WorldVec
{
    return { x, y, z };
}

/** The index of a road's point nearest to a unit direction. */
function nearestPoint({ points }: Pick<RoadLine, "points">, [x, y, z]: Direction): number
{
    let [best, nearest] = [0, Infinity];
    for (let n = 0; n < points.length; n += 3)
    {
        const away = ((points[n] ?? 0) - x) ** 2 + ((points[n + 1] ?? 0) - y) ** 2 + ((points[n + 2] ?? 0) - z) ** 2;
        if (away < nearest) {[best, nearest] = [n / 3, away];}
    }
    return best;
}

// Moves every height but the ends halfway to the mean of its neighbours.
function even(heights: number[]): void
{
    let before = heights[0] ?? 0;
    for (let n = 1; n + 1 < heights.length; n++)
    {
        const height = heights[n] ?? 0;
        heights[n] = height / 2 + (before + (heights[n + 1] ?? 0)) / 4;
        before = height;
    }
}

// How sharply a way over three places turns at the middle one: 0 straight on, 1 square, 4 straight back.
function turn(a: Direction, b: Direction, c: Direction): number
{
    const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - b[0], c[1] - b[1], c[2] - b[2]]] as const;
    const along = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (Math.hypot(...u) * Math.hypot(...v));
    return (1 - along) ** 2;
}

// The angle between the ways from one place to two others.
function bearing(from: WorldVec, a: WorldVec, b: WorldVec): number
{
    const [u, v] = [unit({ x: a.x - from.x, y: a.y - from.y, z: a.z - from.z }), unit({ x: b.x - from.x, y: b.y - from.y, z: b.z - from.z })];
    return angleBetween(u, v);
}

// A smooth line through some places: a Catmull-Rom spline, on the unit sphere.
function curve(line: readonly Direction[], radius: number): Direction[]
{
    const points: Direction[] = [];
    const place = (n: number): Direction => line[Math.min(line.length - 1, Math.max(0, n))] as Direction;
    for (let n = 0; n + 1 < line.length; n++)
    {
        const [p, a, b, q] = [place(n - 1), place(n), place(n + 1), place(n + 2)];
        const count = Math.max(1, Math.round(angleBetween(a, b) * radius / pointsApart));
        for (let k = 0; k < count; k++)
        {
            const t = k / count;
            const at = (c: 0 | 1 | 2): number => a[c] + 0.5 * t * (b[c] - p[c] + t * (2 * p[c] - 5 * a[c] + 4 * b[c] - q[c] + t * (3 * (a[c] - b[c]) + q[c] - p[c])));
            points.push(unit({ x: at(0), y: at(1), z: at(2) }));
        }
    }
    points.push(place(line.length - 1));
    return points;
}

/** A queue that hands out the cell with the least cost first; equal costs in the cells' order, so a route never depends on chance. */
class Queue
{
    private readonly heap: { cell: number; cost: number }[] = [];

    push(cell: number, cost: number): void
    {
        const { heap } = this;
        let n = heap.push({ cell, cost }) - 1;
        while (n > 0)
        {
            const parent = (n - 1) >> 1;
            if (!this.before(n, parent)) {break;}
            this.swap(n, parent);
            n = parent;
        }
    }

    pop(): number | null
    {
        const { heap } = this;
        const top = heap[0];
        const last = heap.pop();
        if (!top || !last) {return null;}
        if (heap.length === 0) {return top.cell;}
        heap[0] = last;
        for (let n = 0; ;)
        {
            let least = n;
            for (const child of [2 * n + 1, 2 * n + 2]) {if (child < heap.length && this.before(child, least)) {least = child;}}
            if (least === n) {return top.cell;}
            this.swap(n, least);
            n = least;
        }
    }

    private before(a: number, b: number): boolean
    {
        const [p, q] = [this.heap[a], this.heap[b]];
        if (!p || !q) {return false;}
        return p.cost < q.cost || p.cost === q.cost && p.cell < q.cell;
    }

    private swap(a: number, b: number): void
    {
        const [p, q] = [this.heap[a], this.heap[b]];
        if (p && q) {[this.heap[a], this.heap[b]] = [q, p];}
    }
}
