import { layOutWorks } from "../industry/compound.ts";
import type { Terrain } from "../terrain.ts";
import { random } from "../terrain.ts";
import type { Direction } from "./habitability.ts";
import { tangents } from "./habitability.ts";
import type { Layout, PlotUse, Point, SiteFrame } from "./layout.ts";
import { layOut, onPlanet, siteFrame } from "./layout.ts";
import type { Road } from "./road-net.ts";
import { roadPoint } from "./road-net.ts";
import { roadWidths } from "./road-works.ts";
import type { Settled } from "./settled.ts";
import type { Site, SiteKind } from "./sites.ts";
import { isWorks, siteCells, siteRoom, smallestAfar, unit } from "./sites.ts";

// Roads, streets, blocks and whole sites round a place, as the ground shader reads them
// (src/settlements/ground-cover.ts): a square window of cells on the plane that touches the planet
// there, and for each cell the shapes that reach it. A pixel looks up its cell and works out its
// distance to those few shapes, so an edge is as sharp as the display at any range, and no mesh
// has to be laid over the ground's changing patches. Three charts lie inside each other: a fine
// one with every street, a middle one with the roads and main streets, and one for the view from
// orbit with the highways. Pure, so it runs in the worker and in Node.

/** The size of one chart. */
export interface ChartSize {
    /** A cell's width in metres, and the cells along the window's side. */
    cell: number;
    cells: number;
    /** A shape is listed in every cell it comes this near to, in metres; so pixels may be up to twice as wide. */
    margin: number;
    /** The texture's height. */
    rows: number;
    /** The shortest stretch of road worth a shape of its own, in metres. */
    stretch: number;
}

/** The charts from the finest to the one for orbit. */
export const chartSizes: readonly ChartSize[] = [
    { cell: 64, cells: 384, margin: 24, rows: 640, stretch: 50 },
    { cell: 512, cells: 256, margin: 180, rows: 288, stretch: 300 },
    { cell: 4096, cells: 256, margin: 1600, rows: 192, stretch: 2500 },
];
/** A chart texture's width; the cells' heads fill the first rows and the shapes follow. */
export const chartWidth = 1024;

/** What a strip of road is, as the shader tells them apart. */
export const stripKinds = { lane: 0, street: 1, main: 2, highway: 3 } as const;
/** The uses of a block in the order the shader numbers them. */
export const blockUses: readonly PlotUse[] = ["centre", "housing", "industry", "farm", "pad"];
/** What a shape's last number is raised by where nobody lives any more. */
export const wornFrom = 16;
/** Sites with a layout kept worked out. */
const layoutsKept = 96;

/** A chart: its texture's texels, four numbers each, and where it lies. */
export interface Chart {
    level: number;
    /** The unit direction its window is centred on. */
    middle: Direction;
    texels: Float32Array;
    /** Whether shapes had to be left out because the texture is full. */
    full: boolean;
}

const layouts = new WeakMap<Settled, Map<number, Layout>>();

/** A site's layout with the roads through it, worked out once. */
export function layoutOf(settled: Settled, site: Site): Layout
{
    let known = layouts.get(settled);
    if (!known) {layouts.set(settled, known = new Map<number, Layout>());}
    let layout = known.get(site.id);
    if (!layout)
    {
        const { prepared, roads } = settled;
        const { perFace = 1 } = siteCells(prepared.kind).find(({ kinds }) => kinds.includes(site.kind)) ?? {};
        const through = roads?.net.roadsNear(unit(site.centre), 1.5 * site.radius) ?? [];
        layout = isWorks(site.kind) ? layOutWorks(prepared, site, through) : layOut(prepared, site, through, siteRoom(prepared.radius, perFace));
        if (known.size >= layoutsKept) {known.clear();}
        known.set(site.id, layout);
    }
    return layout;
}

/** Collects shapes cell by cell and writes them out as texels. */
class Sheet
{
    private readonly lists: { strips: number[][]; blocks: number[][]; discs: number[][] }[];
    private readonly size: ChartSize;
    private readonly half: number;

    constructor(size: ChartSize)
    {
        this.size = size;
        this.half = size.cell * size.cells / 2;
        this.lists = Array.from({ length: size.cells ** 2 }, () => ({ strips: [], blocks: [], discs: [] }));
    }

    /** Adds a shape to every cell within reach of it, by its corners and its distance to a cell's middle. */
    add(list: "strips" | "blocks" | "discs", shape: number[], corners: readonly Point[], widen: number, distance: (x: number, y: number) => number): void
    {
        const { cell, cells, margin } = this.size;
        const reach = widen + margin;
        const range = (axis: 0 | 1): [number, number] =>
        {
            const values = corners.map(corner => corner[axis]);
            return [Math.max(0, Math.floor((Math.min(...values) - reach + this.half) / cell)), Math.min(cells - 1, Math.floor((Math.max(...values) + reach + this.half) / cell))];
        };
        const [[i0, i1], [j0, j1]] = [range(0), range(1)];
        for (let j = j0; j <= j1; j++)
        {
            for (let i = i0; i <= i1; i++)
            {
                if (distance((i + 0.5) * cell - this.half, (j + 0.5) * cell - this.half) > reach + cell * Math.SQRT1_2) {continue;}
                this.lists[j * cells + i]?.[list].push(shape);
            }
        }
    }

    texels(): { texels: Float32Array; full: boolean }
    {
        const { rows } = this.size;
        const texels = new Float32Array(chartWidth * rows * 4);
        let next = this.lists.length;
        let full = false;
        for (const [n, { strips, blocks, discs }] of this.lists.entries())
        {
            const length = 2 * strips.length + 3 * blocks.length + 2 * discs.length;
            if (length === 0) {continue;}
            if (next + length > chartWidth * rows)
            {
                full = true;
                continue;
            }
            texels.set([next, strips.length, blocks.length, discs.length], n * 4);
            for (const shape of [...strips, ...blocks, ...discs])
            {
                texels.set(shape, next * 4);
                next += shape.length / 4;
            }
        }
        return { texels, full };
    }
}

function toSegment(x: number, y: number, [ax, ay]: Point, [bx, by]: Point): number
{
    const [dx, dy] = [bx - ax, by - ay];
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / Math.max(1e-9, dx * dx + dy * dy)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

function toBlock(x: number, y: number, corners: readonly Point[]): number
{
    const sides = corners.map((a, n) => [a, corners[(n + 1) % corners.length] ?? a] as const);
    if (sides.every(([a, b]) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0)) {return 0;}
    return Math.min(...sides.map(([a, b]) => toSegment(x, y, a, b)));
}

/** Draws the chart of a level round a unit direction. */
export function drawChart(settled: Settled, terrain: Terrain, level: number, middle: Direction): Chart
{
    const size = chartSizes[level];
    if (!size) {throw new Error(`No chart ${String(level)}.`);}
    const sheet = new Sheet(size);
    const [east, north] = tangents(middle);
    const { radius, kind } = terrain;
    // As far as the window's corner, along the ground; past a quarter turn there is nothing to see.
    const reach = radius * Math.asin(Math.min(1, size.cell * size.cells * Math.SQRT1_2 / radius));
    const place = (at: Direction): Point | null =>
    {
        if (at[0] * middle[0] + at[1] * middle[1] + at[2] * middle[2] < 0.1) {return null;}
        return [radius * (at[0] * east[0] + at[1] * east[1] + at[2] * east[2]), radius * (at[0] * north[0] + at[1] * north[1] + at[2] * north[2])];
    };
    const strip = (from: Point, to: Point, width: number, look: number, along: number, light: number): void =>
    {
        sheet.add("strips", [...from, ...to, width / 2, look, along, light], [from, to], width / 2, (x, y) => toSegment(x, y, from, to));
    };

    const { net } = settled.roads ?? {};
    for (const road of net?.roadsNear(middle, reach, level === 2 ? "highway" : undefined) ?? []) {drawRoad(road, size.stretch, place, strip);}

    const position = { x: middle[0], y: middle[1], z: middle[2] };
    const largest = siteCells(kind)[0]?.largest ?? 0;
    for (const site of settled.map.sitesNear(position, reach + 1.4 * largest, level === 2 ? smallestAfar(kind) : undefined))
    {
        const at = place(unit(site.centre));
        if (!at) {continue;}
        const worn = site.state === "abandoned" ? wornFrom : 0;
        if (level > 0)
        {
            const [x, y] = at;
            sheet.add("discs", [x, y, site.radius, site.id % 1000, kindIndex[site.kind] + worn, site.society, 0, 0], [at], 1.4 * site.radius, (px, py) => Math.hypot(px - x, py - y));
        }
        if (level === 2 || level === 1 && site.kind !== "city" && site.kind !== "town") {continue;}
        const beyond = size.cell * size.cells / 2 + size.margin + 2.5 * site.radius;
        if (Math.max(Math.abs(at[0]), Math.abs(at[1])) > beyond) {continue;}
        drawLayout(sheet, site, layoutOf(settled, site), level === 0, pointOn(siteFrame(site), radius, place), strip, worn);
    }
    return { level, middle, ...sheet.texels() };
}

const kindIndex: Record<SiteKind, number> = { city: 0, town: 1, hamlet: 2, farm: 3, outpost: 4, plant: 5, mine: 6, geothermal: 7 };

type Strip = (from: Point, to: Point, width: number, look: number, along: number, light: number) => void;

// Turns places on a site's plane into places on the chart's.
function pointOn(frame: SiteFrame, radius: number, place: (at: Direction) => Point | null): (at: Point) => Point
{
    return at => place(onPlanet(frame, at, radius)) ?? [Infinity, Infinity];
}

// A road's lamps thin out away from its ends; `light` is the society whose tint they have, and the lit share after the point.
function drawRoad(road: Road, stretch: number, place: (at: Direction) => Point | null, strip: Strip): void
{
    const { rank, along, society, lived } = road;
    const length = along.at(-1) ?? 0;
    let [last, start] = [place(roadPoint(road, 0)), 0];
    for (let n = 1; n < along.length; n++)
    {
        const here = along[n] ?? 0;
        if (here - start < stretch && n + 1 < along.length) {continue;}
        const to = place(roadPoint(road, n));
        const middle = (start + here) / 2;
        const lit = lived && rank === "highway" ? 0.35 + 0.6 * Math.exp(-Math.min(middle, length - middle) / 3000) : 0;
        if (last && to) {strip(last, to, roadWidths[rank], stripKinds[rank] + (lived ? 0 : wornFrom), start, society + lit);}
        [last, start] = [to, here];
    }
}

function drawLayout(sheet: Sheet, site: Site, { streets, blocks, pad }: Layout, whole: boolean, place: (at: Point) => Point, strip: Strip, worn: number): void
{
    const next = random(site.id % 2 ** 31);
    for (const { from, to, width, main, along } of streets)
    {
        // Where nobody is home, everything runs.
        const out = Math.hypot(...from) / site.radius;
        // Side streets differ in how well they are lit, and towards the edge some aren't at all.
        const chance = next();
        const bright = main ? 1 : chance < 0.35 * out ? 0 : 0.35 + 0.65 * chance;
        const lit = worn ? 0 : site.state === "silent" ? 0.95 : bright * (0.4 + 0.5 * Math.exp(-4 * out * out));
        if (whole || main) {strip(place(from), place(to), width, (main ? stripKinds.main : stripKinds.street) + worn, along, site.society + lit);}
    }
    if (!whole) {return;}
    for (const { corners, use, lots, seed } of blocks)
    {
        const at = corners.map(place);
        const look = blockUses.indexOf(use) + worn;
        const more = use === "pad" ? [pad.radius, pad.heading] : [lots, seed];
        sheet.add("blocks", [...at.flat(), look, ...more, site.society], at, 0, (x, y) => toBlock(x, y, at));
    }
}
