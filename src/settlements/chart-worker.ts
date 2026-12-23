import { planets } from "../system.ts";
import type { Terrain } from "../terrain.ts";
import type { Chart } from "./ground-chart.ts";
import { drawChart, layoutOf } from "./ground-chart.ts";
import type { Direction } from "./habitability.ts";
import type { Pad } from "./landing-pads.ts";
import { padName } from "./names.ts";
import { padLights, padWithin } from "./pads.ts";
import type { RoadBlock } from "./road-works.ts";
import type { Settled } from "./settled.ts";
import { settlementsOf } from "./settled.ts";
import { angleBetween, siteCells, unit } from "./sites.ts";

// Draws the charts of roads and streets for src/settlements/ground-cover.ts off the main thread.
// The finest chart comes with the roads and landing pads round it, so the main thread, which stands
// the ship on their level ground, needn't work them out itself.

/** Asks for the chart of a level round a unit direction on a body. */
export interface ChartQuery {
    /** The body's index in src/system.ts's list of planets. */
    body: number;
    level: number;
    middle: Direction;
}

export interface ChartAnswer {
    body: number;
    chart: Chart;
    /** The roads near the chart's middle; none but for the finest chart. */
    blocks: RoadBlock[];
    /** The landing pads near it, likewise. */
    pads: Pad[];
    /** How long it took. */
    milliseconds: number;
}

/** How far round the finest chart's middle its roads and landing pads are handed over, in metres. */
const handedOver = 9000;

function padsNear(settled: Settled, terrain: Terrain, middle: Direction): Pad[]
{
    const { pads, map } = settled;
    if (!pads) {return [];}
    const largest = siteCells(terrain.kind)[0]?.largest ?? 0;
    const [x, y, z] = middle;
    return map.sitesNear({ x, y, z }, handedOver + padWithin * largest)
        .filter(site => angleBetween(middle, unit(site.centre)) * terrain.radius < handedOver + padWithin * site.radius)
        .map(site => ({ ...pads.padOf(site), name: padName(terrain, site), lights: site.state === "abandoned" ? [] : padLights(terrain, site, layoutOf(settled, site).pad) }));
}

addEventListener("message", ({ data: { body, level, middle } }: MessageEvent<ChartQuery>) =>
{
    const planet = planets[body];
    if (!planet) {throw new Error(`No planet ${String(body)}.`);}
    const start = performance.now();
    const settled = settlementsOf(planet.terrain);
    const chart = drawChart(settled, planet.terrain, level, middle);
    const blocks = level === 0 ? settled.roads?.works.blocksNear(middle, handedOver) ?? [] : [];
    const pads = level === 0 ? padsNear(settled, planet.terrain, middle) : [];
    postMessage({ body, chart, blocks, pads, milliseconds: performance.now() - start } satisfies ChartAnswer, { transfer: [chart.texels.buffer] });
});
