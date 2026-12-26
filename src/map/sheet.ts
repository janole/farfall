import { features } from "../features.ts";
import { layoutOf } from "../settlements/ground-chart.ts";
import type { Direction } from "../settlements/habitability.ts";
import { onPlanet, siteFrame } from "../settlements/layout.ts";
import { siteName } from "../settlements/names.ts";
import { padWithin } from "../settlements/pads.ts";
import type { RoadLine, RoadRank } from "../settlements/road-net.ts";
import { roadPoint } from "../settlements/road-net.ts";
import { settlementsOf } from "../settlements/settled.ts";
import type { SiteKind, SiteState } from "../settlements/sites.ts";
import { angleBetween, siteCells, smallestAfar, unit } from "../settlements/sites.ts";
import type { Terrain } from "../terrain.ts";
import { surfaceAt } from "../terrain.ts";
import type { WorldVec } from "../world.ts";
import type { SheetFrame, SheetPoint } from "./frame.ts";
import { fromSheet, layFrame, onSheet } from "./frame.ts";
import type { Lines } from "./outlines.ts";
import { packLines, waterOutlines } from "./outlines.ts";

// What a map shows of the ground round a place, laid flat on a sheet (src/map/frame.ts):
// settlements, landing pads, roads and the outlines of water, all in metres right and up from the
// sheet's middle. It follows from the planet alone, so the same sheet is the same every time.
// Nothing is drawn here. No three.js, so it runs in the worker and in Node.

/** The ground a sheet is asked for: round a place relative to the planet's centre, out to `reach` metres. */
export interface SheetGround {
    at: WorldVec;
    reach: number;
    /** The cells along a side of the grid the water is looked for on; what it costs goes by their square. */
    cells: number;
    /** The ids of settlements that show however small they are for a wide sheet. */
    always?: readonly number[];
}

/** A settlement on a sheet, with what ranks its name against others. */
export interface SheetSite {
    id: number;
    name: string;
    kind: SiteKind;
    state: SiteState;
    /** How far it reaches from its middle, in metres. */
    radius: number;
    x: number;
    y: number;
}

/** A landing pad on a sheet. */
export interface SheetPad {
    /** The id of its settlement. */
    site: number;
    radius: number;
    x: number;
    y: number;
}

/** The ground round a place, flat. */
export interface MapSheet {
    frame: SheetFrame;
    reach: number;
    /** All that reach into it, so the middle of a big one may lie beyond its edge; bigger kinds first, the works last. */
    sites: SheetSite[];
    /** Only those of settlements big enough here that the pad lies visibly apart from the middle. */
    pads: SheetPad[];
    highways: Lines;
    /** None on a wide sheet. */
    lanes: Lines;
    /** The outlines of seas and lakes, or of what a planet has in their place: closed rings in the square round the sheet. Where they run along its edge they lie outside `reach`. */
    water: Lines;
}

/** Sheets that reach further than this, in metres, show only the bigger settlements and the highways. */
const wide = 70_000;
/** A settlement has its pad on the sheet from this share of the reach on, its radius. */
const padFrom = 0.04;
/** A road's points are at least this share of the reach apart. */
const roadDetail = 0.003;
/** The ground is looked at this finely for water at least, in metres: every lake shows, and the shores are the ones seen from above. */
const waterSpacing = 60;

// The stretches of roads inside a sheet, each with a point beyond its edge where it leaves, without points too close together.
function roadsOn(frame: SheetFrame, reach: number, roads: readonly RoadLine[]): Lines
{
    const gap = roadDetail * reach;
    const lines: number[][] = [];
    for (const road of roads)
    {
        let line: number[] = [];
        let before: SheetPoint | null = null;
        const count = road.points.length / 3;
        const finish = (): void =>
        {
            if (line.length > 2) {lines.push(line);}
            line = [];
        };
        for (let n = 0; n < count; n++)
        {
            const point = onSheet(frame, roadPoint(road, n));
            const [x, y] = point;
            if (Math.hypot(x, y) > reach)
            {
                if (line.length > 0) {line.push(x, y);}
                finish();
                before = point;
                continue;
            }
            if (line.length === 0 && before) {line.push(...before);}
            before = point;
            if (line.length === 0 || n + 1 === count || Math.hypot(x - (line.at(-2) ?? 0), y - (line.at(-1) ?? 0)) >= gap) {line.push(x, y);}
        }
        finish();
    }
    return packLines(lines);
}

function waterOn(terrain: Terrain, frame: SheetFrame, { reach, cells }: SheetGround): Lines
{
    if (terrain.seaLevel === null) {return packLines([]);}
    // Roads and towns stand on dry ground, so the natural ground's shores will do, and working out what is levelled would take longer than all the rest.
    const natural: Terrain = { ...terrain, groundwork: null };
    // A cell more on every side, so that what closes the rings along the edge lies beyond the sheet.
    const step = 2 * reach / (cells - 2);
    const spacing = Math.min(step, waterSpacing);
    return waterOutlines(cells, step, (x, y) => surfaceAt(natural, ...fromSheet(frame, x, y), spacing).depth);
}

/** Draws up the sheet of some ground on a planet. */
export function mapSheet(terrain: Terrain, ground: SheetGround): MapSheet
{
    const { at, reach, always = [] } = ground;
    const frame = layFrame(at, terrain.axis, terrain.radius);
    const none = packLines([]);
    const water = waterOn(terrain, frame, ground);
    if (!features.settlements) {return { frame, reach, sites: [], pads: [], highways: none, lanes: none, water };}

    const settled = settlementsOf(terrain);
    const place = (direction: Direction): { x: number; y: number } =>
    {
        const [x, y] = onSheet(frame, direction);
        return { x, y };
    };
    // A pad may lie well off its settlement's middle.
    const largest = siteCells(terrain.kind)[0]?.largest ?? 0;
    const near = settled.map.sitesNear(at, reach + padWithin * largest, reach > wide ? smallestAfar(terrain.kind) : undefined)
        .filter(({ centre, radius }) => angleBetween(frame.middle, unit(centre)) * terrain.radius < reach + padWithin * radius);
    const small = reach > wide && always.length > 0 ? settled.map.sitesWithIds(at, reach, new Set(always)).filter(({ id }) => near.every(other => other.id !== id)) : [];
    const roads = (rank: RoadRank): Lines => roadsOn(frame, reach, settled.roads?.net.linesNear(frame.middle, reach, rank) ?? []);
    const withPad = settled.pads && reach <= wide ? near.filter(({ radius }) => radius >= padFrom * reach) : [];
    return {
        frame,
        reach,
        sites: [...near, ...small].map(site => ({ id: site.id, name: siteName(terrain, site), kind: site.kind, state: site.state, radius: site.radius, ...place(unit(site.centre)) })),
        pads: withPad.map(site =>
        {
            const { middle, radius } = layoutOf(settled, site).pad;
            return { site: site.id, radius, ...place(onPlanet(siteFrame(site), middle, terrain.radius)) };
        }).filter(({ x, y }) => Math.hypot(x, y) <= reach),
        highways: roads("highway"),
        lanes: reach > wide ? none : roads("lane"),
        water,
    };
}
