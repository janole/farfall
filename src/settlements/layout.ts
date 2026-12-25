import type { Compound } from "../industry/compound.ts";
import type { Terrain } from "../terrain.ts";
import { lakeDistance, random, smoothstep, surfaceAt } from "../terrain.ts";
import type { Direction } from "./habitability.ts";
import { tangents } from "./habitability.ts";
import type { RoadLine } from "./road-net.ts";
import { roadPoint } from "./road-net.ts";
import { roadWidths } from "./road-works.ts";
import type { Site, SiteKind, WorksKind } from "./sites.ts";
import { hashCell, isWorks, unit } from "./sites.ts";

// The streets and plots inside a site. A net of streets starts as a grid lined up with the site's
// main road and is then bent to the land: where the ground slopes, streets turn along and straight
// up it, so a town on level land keeps its grid and one in a valley follows the valley. Every mesh
// of the net is a block, however bent, so blocks need no search: streets are the net's edges where
// someone lives, and what each block is used for follows from where it lies. Beyond the last
// streets the meshes widen into fields.
//
// Everything is in metres on the plane that touches the planet at the site's middle, along
// `tangents` of it. It follows from the site, the ground and the roads through it alone. Pure, so
// it runs in the worker and in Node.

/** A place on a site's plane, in metres from its middle. */
export type Point = readonly [number, number];
/** What a block or a plot is for. */
export type PlotUse = "centre" | "housing" | "industry" | "farm" | "pad";

/** One street from crossing to crossing. */
export interface Street {
    from: Point;
    to: Point;
    width: number;
    /** Whether it is one of the few main streets. */
    main: boolean;
    /** The metres along its line to its start, for what repeats along it. */
    along: number;
    /** The number of that line: the streets on it, from one end of the site to the other, are one street with one name. */
    line: number;
}

/** The ground between streets, its corners in order round it. */
export interface Block {
    corners: readonly [Point, Point, Point, Point];
    use: PlotUse;
    /** Plots along its first side; there are two rows of them, back to back. */
    lots: number;
    /** A random number of its own, 0 to 1; neighbouring fields that are farmed together share it. */
    seed: number;
}

/** One building plot, its first side on the street. */
export interface Plot {
    corners: readonly [Point, Point, Point, Point];
    use: PlotUse;
}

/** The place to land at. */
export interface PadPlace {
    middle: Point;
    radius: number;
    /** Where ships come in from, as a bearing in radians from the plane's first axis. */
    heading: number;
}

/** A site's streets, blocks and landing pad. */
export interface Layout {
    streets: readonly Street[];
    blocks: readonly Block[];
    pad: PadPlace;
    /** The ground a block loses to the street along each side, in metres. */
    margin: number;
    /** The roads through the site, as lines on its plane, with their widths. */
    roads: readonly { line: readonly Point[]; width: number }[];
    /** What stands where in works; null for places people live in. */
    compound: Compound | null;
}

/** How one kind of site is laid out. */
interface Plan {
    /** The least and greatest width of a block, in metres. */
    block: readonly [number, number];
    /** Every so many streets is a main one. */
    mainEvery: number;
    width: number;
    mainWidth: number;
    /** How far fields reach, in the site's radii, and their width in blocks. */
    fields: number;
    fieldSize: number;
    /** How much the net wanders on level land, in radians. */
    wander: number;
    /** A plot's width along the street, in metres. */
    lot: number;
    padRadius: number;
}

const plans: Record<Exclude<SiteKind, WorksKind>, Plan> = {
    city: { block: [105, 170], mainEvery: 6, width: 11, mainWidth: 24, fields: 1.3, fieldSize: 2.2, wander: 0.1, lot: 30, padRadius: 40 },
    town: { block: [80, 135], mainEvery: 5, width: 8, mainWidth: 15, fields: 1.6, fieldSize: 2, wander: 0.2, lot: 24, padRadius: 32 },
    hamlet: { block: [60, 95], mainEvery: 4, width: 6, mainWidth: 8, fields: 2, fieldSize: 1.9, wander: 0.45, lot: 24, padRadius: 22 },
    farm: { block: [65, 100], mainEvery: 4, width: 5, mainWidth: 6, fields: 2.4, fieldSize: 1.8, wander: 0.35, lot: 40, padRadius: 20 },
    outpost: { block: [60, 90], mainEvery: 3, width: 7, mainWidth: 12, fields: 1, fieldSize: 1, wander: 0.05, lot: 34, padRadius: 26 },
};

/** How far round works the ground is kept clear, in their radii. */
const worksClear = 1.05;

/** The share of field meshes that are farmed, by the kind of planet. */
const farmed = { earth: 0.86, desert: 0.3, moon: 0, ice: 0, volcanic: 0, gas: 0 } as const;
/** Slopes, in metres per metre, at which the net starts to follow the land and does so wholly, and at which nothing is built. */
const slopes = { follow: 0.015, wholly: 0.07, most: 0.2 } as const;
/** The net's ground is sampled this many times from the middle to the edge, but no finer than this many metres. */
const samples = { most: 16, step: 60 } as const;
/** Passes that even the net out once it is bent. */
const passes = 12;
/** A street this near a road through the site, in blocks, all along gives way to it. */
const besideRoad = 0.3;
/** The pavement between a street and the plots, in metres. */
const pavement = 3;
/** The least ground between a pad and a road through the site, in metres. */
const padVerge = 10;
/** No pad is built this near a lake's middle, in its radii: the lake would cut into its level ground. */
const padShore = 1.45;

/** A site's directions: its middle and the two axes of its plane. */
export interface SiteFrame {
    middle: Direction;
    east: Direction;
    north: Direction;
}

/** The plane a site's layout lies on. */
export function siteFrame(site: Site): SiteFrame
{
    const middle = unit(site.centre);
    const [east, north] = tangents(middle);
    return { middle, east, north };
}

/** The unit direction of a place on a site's plane, on a planet of a radius. */
export function onPlanet({ middle, east, north }: SiteFrame, [x, y]: Point, radius: number): Direction
{
    const [a, b] = [x / radius, y / radius];
    const c = Math.sqrt(1 - a * a - b * b);
    return [c * middle[0] + a * east[0] + b * north[0], c * middle[1] + a * east[1] + b * north[1], c * middle[2] + a * east[2] + b * north[2]];
}

/** Smooth noise from 0 to 1 over the plane, from a seed. */
function noise(seed: number, x: number, y: number): number
{
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [u, v] = [smoothstep(0, 1, x - i), smoothstep(0, 1, y - j)];
    const at = (a: number, b: number): number => hashCell(seed, a, b)[0] / 2 ** 32;
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}

/** The land round a site: which way a street would run there, how steep it is and whether it is under water. */
interface Land {
    turn: (x: number, y: number) => number;
    slope: (x: number, y: number) => number;
    wet: (x: number, y: number) => boolean;
}

// Samples the ground on a square grid and turns its slopes into the net's bearing.
function survey(terrain: Terrain, frame: SiteFrame, extent: number, base: number, wander: number, seed: number): Land
{
    const count = Math.max(4, Math.min(samples.most, Math.ceil(extent / samples.step)));
    const step = extent / count;
    // One more all round, for the slopes at the edge.
    const width = 2 * count + 3;
    const heights = new Float64Array(width * width);
    const under = new Uint8Array(width * width);
    for (let j = 0; j < width; j++)
    {
        for (let i = 0; i < width; i++)
        {
            const { height, depth } = surfaceAt(terrain, ...onPlanet(frame, [(i - count - 1) * step, (j - count - 1) * step], terrain.radius), Math.min(step, 60));
            heights[j * width + i] = height;
            under[j * width + i] = depth > -1.5 ? 1 : 0;
        }
    }
    const [steep, cos, sin] = [new Float64Array(width * width), new Float64Array(width * width), new Float64Array(width * width)];
    for (let j = 0; j < width; j++)
    {
        for (let i = 0; i < width; i++)
        {
            const at = (a: number, b: number): number => heights[Math.min(width - 1, Math.max(0, j + b)) * width + Math.min(width - 1, Math.max(0, i + a))] ?? 0;
            const [du, dv] = [(at(1, 0) - at(-1, 0)) / (2 * step), (at(0, 1) - at(0, -1)) / (2 * step)];
            const k = j * width + i;
            steep[k] = Math.hypot(du, dv);
            const follow = smoothstep(slopes.follow, slopes.wholly, steep[k] ?? 0);
            const stray = wander * 2 * (noise(seed, (i - count) * step / 320 + 9.5, (j - count) * step / 320 + 3.5) - 0.5);
            // A net looks the same turned by a quarter, so its bearing is averaged four times over.
            const [land, plain] = [4 * (Math.atan2(dv, du) - base), 4 * stray];
            cos[k] = follow * Math.cos(land) + (1 - follow) * Math.cos(plain) + 0.35;
            sin[k] = follow * Math.sin(land) + (1 - follow) * Math.sin(plain);
        }
    }
    const read = (values: Float64Array, x: number, y: number): number =>
    {
        const [u, v] = [Math.min(width - 1.001, Math.max(0, x / step + count + 1)), Math.min(width - 1.001, Math.max(0, y / step + count + 1))];
        const [i, j] = [Math.floor(u), Math.floor(v)];
        const [a, b, k] = [u - i, v - j, j * width + i];
        return ((values[k] ?? 0) * (1 - a) + (values[k + 1] ?? 0) * a) * (1 - b) + ((values[k + width] ?? 0) * (1 - a) + (values[k + width + 1] ?? 0) * a) * b;
    };
    return {
        turn: (x, y) => base + Math.atan2(read(sin, x, y), read(cos, x, y)) / 4,
        slope: (x, y) => read(steep, x, y),
        wet: (x, y) => (under[Math.round(Math.min(width - 1, Math.max(0, y / step + count + 1))) * width + Math.round(Math.min(width - 1, Math.max(0, x / step + count + 1)))] ?? 0) > 0,
    };
}

// The widths of the net's meshes from the middle out to one side: blocks, then fields.
function meshes(plan: Plan, reach: number, extent: number, next: () => number): number[]
{
    const [least, most] = plan.block;
    const widths: number[] = [];
    for (let out = 0; out < extent;)
    {
        const width = (least + (most - least) * next()) * (out < reach ? 1 : plan.fieldSize);
        widths.push(width);
        out += width;
    }
    return widths;
}

/** How far from its middle a site's fields reach, in metres, given the most its cell has room for. */
export function fieldReach({ kind, radius }: Site, room: number): number
{
    return Math.min((isWorks(kind) ? worksClear : plans[kind].fields) * radius, room);
}

/** Lays a site out on a planet's prepared ground, with the roads that come near it; it reaches at most `room` metres from its middle. */
export function layOut(terrain: Terrain, site: Site, roads: readonly RoadLine[], room: number): Layout
{
    if (isWorks(site.kind)) {throw new Error("Works are laid out by src/industry/compound.ts.");}
    const plan = plans[site.kind];
    const { radius } = site;
    const seed = site.id % 2 ** 31;
    const next = random(seed);
    const extent = fieldReach(site, room);
    const frame = siteFrame(site);
    const through = roadsThrough(frame, roads, extent, terrain.radius);
    const base = through[0] ? leaving(through[0].line, radius) : next() * Math.PI;
    const land = survey(terrain, frame, extent, base, plan.wander, seed);
    /** How far out of the settlement a place is: 1 at its ragged edge. */
    const how = (x: number, y: number): number => Math.hypot(x, y) / radius * (0.72 + 0.62 * noise(seed + 1, x / radius * 2.3 + 40, y / radius * 2.3 + 40));

    // The net's lines each way, counted from the middle, and its crossings.
    const [right, left, up, down] = [meshes(plan, radius, extent, next), meshes(plan, radius, extent, next), meshes(plan, radius, extent, next), meshes(plan, radius, extent, next)];
    const [acrossU, acrossV] = [[...[...left].reverse(), ...right], [...[...down].reverse(), ...up]];
    const [middleI, middleJ, countI, countJ] = [left.length, down.length, acrossU.length + 1, acrossV.length + 1];
    const net = weave(land, acrossU, acrossV, middleI, middleJ);
    const spot = (i: number, j: number): Point => net[j * countI + i] ?? [0, 0];
    const main = (i: number, middle: number): boolean => (i - middle) % plan.mainEvery === 0;

    // Where people live: on dry, gentle ground, as far as it can be reached by street from the middle.
    const good = (i: number, j: number): boolean =>
    {
        const [x, y] = spot(i, j);
        return how(x, y) < 1 && Math.hypot(x, y) < room * 0.95 && land.slope(x, y) < slopes.most && !land.wet(x, y);
    };
    const lived = new Uint8Array(countI * countJ);
    const open: [number, number][] = [[middleI, middleJ]];
    lived[middleJ * countI + middleI] = 1;
    for (let at = open.pop(); at; at = open.pop())
    {
        for (const [a, b] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const)
        {
            const [i, j] = [at[0] + a, at[1] + b];
            if (i < 0 || j < 0 || i >= countI || j >= countJ || lived[j * countI + i] || !good(i, j)) {continue;}
            lived[j * countI + i] = 1;
            open.push([i, j]);
        }
    }
    const isLived = (i: number, j: number): boolean => lived[j * countI + i] === 1;

    const beside = plan.block[0] * besideRoad;
    const toRoads = through.map(({ line }) => distanceWithin(line));
    const nearRoad = Uint8Array.from(net, ([x, y], k) => lived[k] && toRoads.some(distance => distance(x, y, beside) < beside) ? 1 : 0);
    // The land can bend the net until it folds; nothing is built there.
    const sound = new Uint8Array(countI * countJ);
    for (let j = 0; j + 1 < countJ; j++) {for (let i = 0; i + 1 < countI; i++) {sound[j * countI + i] = folded([spot(i, j), spot(i + 1, j), spot(i + 1, j + 1), spot(i, j + 1)]) ? 0 : 1;}}
    const streets: Street[] = [];
    const run = (i: number, j: number, di: number, dj: number, along: number): number =>
    {
        const [from, to] = [spot(i, j), spot(i + di, j + dj)];
        const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
        const big = di > 0 ? main(j, middleJ) : main(i, middleI);
        const nominal = (di > 0 ? acrossU[i] : acrossV[j]) ?? 0;
        const between = sound[j * countI + i] === 1 || sound[(j - di) * countI + i - dj] === 1;
        if (!isLived(i, j) || !isLived(i + di, j + dj) || !between || length < 0.5 * nominal || length > 1.8 * nominal) {return along + length;}
        // Away from the middle some streets were never built, so not every block is a square.
        const missing = hashCell(seed + 2, i, j, di)[0] / 2 ** 32 < 0.05 + 0.3 * how(from[0], from[1]);
        if (!big && missing || nearRoad[j * countI + i] && nearRoad[(j + dj) * countI + i + di]) {return along + length;}
        streets.push({ from, to, width: big ? plan.mainWidth : plan.width, main: big, along, line: di > 0 ? 2 * j : 2 * i + 1 });
        return along + length;
    };
    for (let j = 0; j < countJ; j++) {for (let i = 0, along = 0; i + 1 < countI; i++) {along = run(i, j, 1, 0, along);}}
    for (let i = 0; i < countI; i++) {for (let j = 0, along = 0; j + 1 < countJ; j++) {along = run(i, j, 0, 1, along);}}

    const blocks: Block[] = [];
    const works = next() * 2 * Math.PI;
    for (let j = 0; j + 1 < countJ; j++)
    {
        for (let i = 0; i + 1 < countI; i++)
        {
            const corners = [spot(i, j), spot(i + 1, j), spot(i + 1, j + 1), spot(i, j + 1)] as const;
            if (!sound[j * countI + i]) {continue;}
            const [x, y] = middleOf(corners);
            const away = Math.hypot(x, y);
            if (away > extent * 0.92 || land.wet(x, y) || corners.some(([a, b]) => land.wet(a, b))) {continue;}
            const settled = isLived(i, j) && isLived(i + 1, j) && isLived(i + 1, j + 1) && isLived(i, j + 1);
            const own = hashCell(seed + 3, i, j)[0] / 2 ** 32;
            const lots = Math.max(1, Math.round(Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]) / plan.lot));
            if (settled)
            {
                const out = how(x, y);
                const side = Math.abs(Math.atan2(Math.sin(Math.atan2(y, x) - works), Math.cos(Math.atan2(y, x) - works)));
                const use = out < 0.24 && site.kind !== "farm" ? "centre" : out > 0.42 && side < 0.55 && site.kind !== "farm" || site.kind === "outpost" && own < 0.5 ? "industry" : "housing";
                blocks.push({ corners, use, lots: use === "industry" ? Math.max(1, Math.round(lots / 2)) : lots, seed: own });
                continue;
            }
            // Fields next to each other are often one farmer's.
            const shared = hashCell(seed + 4, i >> 1, Math.floor(j / 3))[0] / 2 ** 32;
            const fallow = noise(seed + 5, x / 700 + 20, y / 700 + 20) * 0.7 + own * 0.3;
            if (land.slope(x, y) > slopes.most * 0.7 || fallow > farmed[terrain.kind] * (1.15 - 0.45 * away / extent)) {continue;}
            blocks.push({ corners, use: "farm", lots: 1, seed: own < 0.6 ? shared : own });
        }
    }
    const byLake = ([x, y]: Point): boolean => lakeDistance(terrain, ...onPlanet(frame, [x, y], terrain.radius)) < padShore;
    const pad = placePad(blocks, { land, plan, radius, base, through, byLake });
    return { streets, blocks, pad, margin: plan.mainWidth / 2 + pavement, roads: through, compound: null };
}

/** The roads that come into a site, on its plane, the busiest and longest first. */
export function roadsThrough(frame: SiteFrame, roads: readonly RoadLine[], extent: number, planet: number): Layout["roads"]
{
    const lines = roads.flatMap(road =>
    {
        const line = Array.from({ length: road.points.length / 3 }, (_, n): Point =>
        {
            const [x, y, z] = roadPoint(road, n);
            return [planet * (x * frame.east[0] + y * frame.east[1] + z * frame.east[2]), planet * (x * frame.north[0] + y * frame.north[1] + z * frame.north[2])];
        });
        // Points on the far side of the planet land on the plane too, but no road is that long.
        const first = line.findIndex(([x, y]) => Math.hypot(x, y) < extent);
        let last = line.length - 1;
        while (last > first && Math.hypot(...line[last] ?? [0, 0]) >= extent) {last--;}
        return first < 0 ? [] : [{ line: line.slice(Math.max(0, first - 1), last + 2), width: roadWidths[road.rank] }];
    }).filter(({ line }) => line.length > 1);
    return lines.sort((a, b) => b.width - a.width || b.line.length - a.line.length);
}

/** The bearing of a road where it leaves a site's middle. */
export function leaving(line: readonly Point[], radius: number): number
{
    const [first, last] = [line[0] ?? [0, 0], line.at(-1) ?? [0, 0]];
    const outward = Math.hypot(...first) < Math.hypot(...last) ? line : [...line].reverse();
    const [x, y] = outward.find(point => Math.hypot(...point) > radius * 0.5) ?? outward.at(-1) ?? [1, 0];
    return Math.atan2(y, x);
}

// Places the net's crossings: ring by ring from the middle, each one a mesh further along the land's
// bearing than its neighbours nearer the middle, then evened out so that no mesh is squeezed.
function weave(land: Land, acrossU: readonly number[], acrossV: readonly number[], middleI: number, middleJ: number): Point[]
{
    const [countI, countJ] = [acrossU.length + 1, acrossV.length + 1];
    const [xs, ys] = [new Float64Array(countI * countJ), new Float64Array(countI * countJ)];
    /** Where a crossing would like to be, going by the one a step before it. */
    const wish = [0, 0];
    const stepFrom = (i: number, j: number, di: number, dj: number): void =>
    {
        const k = j * countI + i;
        const [x, y] = [xs[k] ?? 0, ys[k] ?? 0];
        const far = di === 0 ? acrossV[dj > 0 ? j : j - 1] ?? 0 : acrossU[di > 0 ? i : i - 1] ?? 0;
        const turn = land.turn(x, y);
        const [c, s] = [Math.cos(turn) * far, Math.sin(turn) * far];
        wish[0] = (wish[0] ?? 0) + x + di * c - dj * s;
        wish[1] = (wish[1] ?? 0) + y + di * s + dj * c;
    };
    const order = Array.from({ length: countI * countJ }, (_, k) => k).sort((a, b) => ring(a) - ring(b) || a - b);
    function ring(k: number): number
    {
        return Math.abs(k % countI - middleI) + Math.abs(Math.floor(k / countI) - middleJ);
    }
    for (const k of order.slice(1))
    {
        const [i, j] = [k % countI, Math.floor(k / countI)];
        const [di, dj] = [Math.sign(i - middleI), Math.sign(j - middleJ)];
        wish.fill(0);
        if (di !== 0) {stepFrom(i - di, j, di, 0);}
        if (dj !== 0) {stepFrom(i, j - dj, 0, dj);}
        const from = Math.abs(di) + Math.abs(dj);
        [xs[k], ys[k]] = [(wish[0] ?? 0) / from, (wish[1] ?? 0) / from];
    }
    for (let pass = 0; pass < passes; pass++)
    {
        for (const k of order.slice(1))
        {
            const [i, j] = [k % countI, Math.floor(k / countI)];
            let from = 0;
            wish.fill(0);
            for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const)
            {
                if (i + a < 0 || j + b < 0 || i + a >= countI || j + b >= countJ) {continue;}
                stepFrom(i + a, j + b, -a, -b);
                from++;
            }
            [xs[k], ys[k]] = [(wish[0] ?? 0) / from, (wish[1] ?? 0) / from];
        }
    }
    return Array.from(xs, (x, k) => [x, ys[k] ?? 0]);
}

// Whether a mesh is bent so far that it is no block: a corner that turns the wrong way or hardly at all.
function folded(corners: Block["corners"]): boolean
{
    return corners.some((at, n) =>
    {
        const [before, after] = [corners[(n + 3) % 4] ?? at, corners[(n + 1) % 4] ?? at];
        const [a, b, c, d] = [at[0] - before[0], at[1] - before[1], after[0] - at[0], after[1] - at[1]];
        return a * d - b * c < 0.35 * Math.hypot(a, b) * Math.hypot(c, d);
    });
}

function middleOf(corners: Block["corners"]): Point
{
    return [corners.reduce((sum, [x]) => sum + x, 0) / 4, corners.reduce((sum, [, y]) => sum + y, 0) / 4];
}

/** What the pad's place goes by: the site's land, plan, radius and bearing, the roads through it and where lakes are too near. */
interface PadGround {
    land: Land;
    plan: Plan;
    radius: number;
    base: number;
    through: Layout["roads"];
    byLake: (at: Point) => boolean;
}

// The pad takes the most level block with room for it towards the edge of the site, or a small site's best one; with none, the level middle.
function placePad(blocks: Block[], { land, plan, radius, base, through, byLake }: PadGround): PadPlace
{
    let [best, least, size] = [-1, Infinity, 0];
    const roads = through.map(({ line, width }) => ({ away: distanceWithin(line), clear: width / 2 + padVerge }));
    blocks.forEach(({ corners, use }, n) =>
    {
        if (use === "farm") {return;}
        const middle = middleOf(corners);
        // It has to fit between the streets and clear of the roads.
        const room = Math.min(plan.padRadius,
            ...corners.map((corner, k) => distanceTo([corner, corners[(k + 1) % 4] ?? corner], ...middle) - plan.width / 2 - pavement),
            ...roads.map(({ away, clear }) => away(...middle, plan.padRadius + clear) - clear));
        const cost = land.slope(...middle) * 12 + Math.abs(Math.hypot(...middle) / radius - 0.55) + (use === "centre" ? 0.4 : 0) + 3 * (1 - room / plan.padRadius) + (byLake(middle) ? 5 : 0);
        if (cost < least) {[best, least, size] = [n, cost, room];}
    });
    const block = blocks[best];
    if (!block) {return { middle: [0, 0], radius: plan.padRadius, heading: base };}
    const middle = middleOf(block.corners);
    blocks[best] = { ...block, use: "pad" };
    return { middle, radius: size, heading: Math.atan2(middle[1], middle[0]) };
}

// How far a place is from a line, or Infinity where that is `limit` or more. For the many places of
// a city: far from the line it passes over as many of its points as could not bring it near enough.
function distanceWithin(line: readonly Point[]): (x: number, y: number, limit: number) => number
{
    let longest = 1e-9;
    for (let n = 1; n < line.length; n++) {longest = Math.max(longest, Math.hypot((line[n]?.[0] ?? 0) - (line[n - 1]?.[0] ?? 0), (line[n]?.[1] ?? 0) - (line[n - 1]?.[1] ?? 0)));}
    return (x, y, limit) =>
    {
        let least = Infinity;
        for (let n = 0; n + 1 < line.length;)
        {
            const [[ax, ay], [bx, by]] = [line[n] ?? [0, 0], line[n + 1] ?? [0, 0]];
            const over = Math.floor((Math.sqrt((x - ax) ** 2 + (y - ay) ** 2) - limit) / longest) - 1;
            if (over > 0)
            {
                n += over;
                continue;
            }
            const [dx, dy] = [bx - ax, by - ay];
            const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / Math.max(1e-9, dx * dx + dy * dy)));
            least = Math.min(least, Math.hypot(x - ax - t * dx, y - ay - t * dy));
            n++;
        }
        return least < limit ? least : Infinity;
    };
}

/** How far a place is from a line, in metres. */
export function distanceTo(line: readonly Point[], x: number, y: number): number
{
    let least = Infinity;
    for (let n = 1; n < line.length; n++)
    {
        const [[ax, ay], [bx, by]] = [line[n - 1] ?? [0, 0], line[n] ?? [0, 0]];
        const [dx, dy] = [bx - ax, by - ay];
        const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / Math.max(1e-9, dx * dx + dy * dy)));
        least = Math.min(least, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
    return least;
}

/**
 * A block's building plots: two rows back to back along its first and third sides, clear of the
 * streets and of the roads through the site. Fields and the pad have none.
 */
export function plotsOf({ roads, margin }: Pick<Layout, "roads" | "margin">, { corners, use, lots }: Block): Plot[]
{
    if (use === "farm" || use === "pad") {return [];}
    const [p, q, r, s] = corners;
    const deep = Math.max(1, Math.min(distanceTo([p, q], ...s), distanceTo([p, q], ...r)));
    const wide = Math.max(1, Math.min(distanceTo([p, s], ...q), distanceTo([p, s], ...r)));
    const [u0, v0] = [Math.min(0.3, margin / wide), Math.min(0.3, margin / deep)];
    const at = (u: number, v: number): Point =>
    {
        const part = (c: 0 | 1): number => (p[c] * (1 - u) + q[c] * u) * (1 - v) + (s[c] * (1 - u) + r[c] * u) * v;
        return [part(0), part(1)];
    };
    const plots: Plot[] = [];
    for (let n = 0; n < lots; n++)
    {
        const [a, b] = [u0 + (1 - 2 * u0) * n / lots, u0 + (1 - 2 * u0) * (n + 1) / lots];
        for (const [front, back] of [[v0, 0.5], [1 - v0, 0.5]] as const)
        {
            // Always round the same way, starting along the street.
            const plot = front < back ? [at(a, front), at(b, front), at(b, back), at(a, back)] as const : [at(b, front), at(a, front), at(a, back), at(b, back)] as const;
            const [x, y] = middleOf(plot);
            const half = Math.hypot(plot[2][0] - plot[0][0], plot[2][1] - plot[0][1]) / 2;
            if (roads.every(road => distanceTo(road.line, x, y) > road.width / 2 + half)) {plots.push({ corners: plot, use });}
        }
    }
    return plots;
}
