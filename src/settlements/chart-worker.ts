import { planets } from "../system.ts";
import type { Chart } from "./ground-chart.ts";
import { drawChart } from "./ground-chart.ts";
import type { Direction } from "./habitability.ts";
import type { RoadBlock } from "./road-works.ts";
import { settlementsOf } from "./settled.ts";

// Draws the charts of roads and streets for src/settlements/ground-cover.ts off the main thread.
// The finest chart comes with the roads round it, so the main thread, which stands the ship on
// their beds, needn't work them out itself.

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
    /** How long it took. */
    milliseconds: number;
}

/** How far round the finest chart's middle its roads are handed over, in metres. */
const handedOver = 9000;

addEventListener("message", ({ data: { body, level, middle } }: MessageEvent<ChartQuery>) =>
{
    const planet = planets[body];
    if (!planet) {throw new Error(`No planet ${String(body)}.`);}
    const start = performance.now();
    const settled = settlementsOf(planet.terrain);
    const chart = drawChart(settled, planet.terrain, level, middle);
    const blocks = level === 0 ? settled.roads?.works.blocksNear(middle, handedOver) ?? [] : [];
    postMessage({ body, chart, blocks, milliseconds: performance.now() - start } satisfies ChartAnswer, { transfer: [chart.texels.buffer] });
});
