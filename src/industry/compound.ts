import type { Block, Layout, Point, Street } from "../settlements/layout.ts";
import { distanceTo, leaving, roadsThrough, siteFrame } from "../settlements/layout.ts";
import type { RoadLine } from "../settlements/road-net.ts";
import type { Site, WorksKind } from "../settlements/sites.ts";
import type { Terrain } from "../terrain.ts";
import { random } from "../terrain.ts";

// How works are laid out: a fenced rectangle lined up with the road that comes in, with a road
// round it inside the fence, one down its middle and streets across, which cut it into two rows of
// cells. One cell at a corner is the landing pad and each other one holds a unit, such as a tank
// farm or a refinery (src/industry/units.ts). It is a settlement's layout like any other, so the
// ground's charts draw its streets and its pad is levelled and lit. Pure, so it runs in the
// workers and in Node.

/** What a cell can hold. */
export type UnitName = "power" | "refinery" | "tanks" | "halls" | "yard" | "silos" | "headframe" | "derricks" | "crusher" | "excavator" | "camp" | "wells" | "turbine" | "separators" | "pool";

/** One cell, along the compound's own axes: the first runs out through the gate. */
export interface Cell {
    unit: UnitName | "pad";
    middle: Point;
    /** Its width along each axis, in metres. */
    size: Point;
}

/** What stands where in works. */
export interface Compound {
    /** The bearing of the compound's first axis on the site's plane, in radians. */
    turn: number;
    /** Half the fence's sides, in metres. */
    half: Point;
    cells: readonly Cell[];
}

/** Units in the order they are given a cell, by kind of works; a plant or a mine takes the list that goes with its name (src/settlements/names.ts), which has four words for each. */
const programmes: Record<WorksKind, readonly (readonly UnitName[])[]> = {
    plant: [
        ["refinery", "tanks", "power", "refinery", "yard", "silos", "tanks"],
        ["halls", "power", "yard", "silos", "halls", "tanks", "yard"],
        ["power", "halls", "tanks", "yard", "power", "silos", "refinery"],
        ["refinery", "silos", "tanks", "halls", "power", "refinery", "yard"],
    ],
    mine: [
        ["headframe", "crusher", "excavator", "camp", "yard", "derricks", "tanks"],
        ["excavator", "crusher", "camp", "derricks", "silos", "yard", "crusher"],
        ["headframe", "derricks", "crusher", "camp", "silos", "headframe", "yard"],
        ["crusher", "excavator", "headframe", "silos", "camp", "derricks", "tanks"],
    ],
    geothermal: [["turbine", "wells", "separators", "pool", "wells", "tanks", "wells"], ["wells", "turbine", "pool", "separators", "wells", "yard", "wells"]],
};

/** The fence's half sides, in the site's radii. */
const sides = [0.74, 0.5] as const;
/** Works with at least this radius have four cells to a row, smaller ones three. */
const wide = 400;
/** Widths in metres: of the streets, of the strip kept free along the middle road each way, and of the ground kept from a cell to a street's middle. */
const widths = { street: 7, main: 10, middle: 22, beside: 9 } as const;
/** How far the road round the compound runs inside the fence, in metres. */
const inside = 9;
/** The landing pad's radius, in metres. */
const padRadius = 28;

/** A place in a compound as one on its site's plane. */
export function onSite({ turn }: Pick<Compound, "turn">, [x, y]: Point): Point
{
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    return [x * c - y * s, x * s + y * c];
}

/** Lays works out, with the roads that come near them. */
export function layOutWorks(terrain: Terrain, site: Site, roads: readonly RoadLine[]): Layout
{
    const { radius, kind } = site;
    const next = random(site.id % 2 ** 31);
    const through = roadsThrough(siteFrame(site), roads, 1.15 * radius, terrain.radius);
    const turn = through[0] ? leaving(through[0].line, radius) : next() * 2 * Math.PI;
    const half: Point = [sides[0] * radius, sides[1] * radius];
    const columns = radius >= wide ? 4 : 3;
    const [outX, outY] = [half[0] - inside, half[1] - inside];
    const step = 2 * outX / columns;
    const place = (x: number, y: number): Point => onSite({ turn }, [x, y]);

    const programmesHere = programmes[isWorksKind(kind)];
    const programme = programmesHere[site.id % programmesHere.length] ?? [];
    const padRow = next() < 0.5 ? 0 : 1;
    const cells: Cell[] = [];
    // The first units go where they are seen first: beside the pad, by the gate.
    const order = Array.from({ length: 2 * columns }, (_, n) => ({ column: columns - 1 - (n >> 1), row: n % 2 }));
    let given = 0;
    for (const { column, row } of order)
    {
        const unit = column === columns - 1 && row === padRow ? "pad" : programme[given++ % programme.length] ?? "yard";
        const [y0, y1] = [widths.middle, outY - widths.beside];
        cells.push({ unit, middle: [-outX + (column + 0.5) * step, (row === 0 ? -1 : 1) * (y0 + y1) / 2], size: [step - 2 * widths.beside, y1 - y0] });
    }

    const streets: Street[] = [];
    const street = (from: Point, to: Point, main: boolean, line: number, along = 0): void =>
    {
        streets.push({ from: place(...from), to: place(...to), width: main ? widths.main : widths.street, main, along, line });
    };
    // The road through the gate goes on as the one down the middle.
    street([-outX, 0], [half[0] + 12, 0], true, 0);
    [-outY, outY].forEach((y, n) => {street([-outX, y], [outX, y], false, 2 + 2 * n);});
    for (let n = 0; n <= columns; n++) {street([-outX + n * step, -outY], [-outX + n * step, outY], false, 2 * n + 1);}

    const blocks = cells.map(({ unit, middle: [x, y], size: [w, d] }, n): Block =>
    {
        const [a, b] = [w / 2 + widths.beside - widths.street / 2, d / 2 + 4];
        return { corners: [place(x - a, y - b), place(x + a, y - b), place(x + a, y + b), place(x - a, y + b)], use: unit === "pad" ? "pad" : "industry", lots: 1 + n % 2, seed: next() };
    });
    const pad = cells.find(({ unit }) => unit === "pad")?.middle ?? [0, 0];
    return {
        streets,
        blocks,
        pad: { middle: place(...pad), radius: padRadius, heading: turn + (pad[1] < 0 ? -1 : 1) * 1.1 },
        margin: widths.beside,
        roads: through,
        compound: { turn, half, cells },
    };
}

function isWorksKind(kind: Site["kind"]): WorksKind
{
    if (kind === "plant" || kind === "mine" || kind === "geothermal") {return kind;}
    throw new Error(`A ${kind} is no works.`);
}

/** Whether a circle in a compound is clear of the roads that come in. */
export function clearOfRoads(compound: Compound, roads: Layout["roads"], middle: Point, radius: number): boolean
{
    const at = onSite(compound, middle);
    return roads.every(({ line, width }) => distanceTo(line, ...at) > width / 2 + radius + 1);
}
