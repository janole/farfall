// The outlines of water on a square grid of depths, by marching squares. Each ring is closed and
// has the water on its left, so filling them all by either rule leaves islands open. Water that
// reaches the grid's edge is closed along that edge. The cost is bounded by the grid, however
// much coast there is. No three.js, so it runs in the worker and in Node.

/** Lines or rings in two flat arrays: line n has the points from `starts[n]` up to `starts[n + 1]`, two numbers each. */
export interface Lines {
    points: Float32Array<ArrayBuffer>;
    starts: Uint32Array<ArrayBuffer>;
}

/** Packs lines, each a flat list of x and y. */
export function packLines(lines: readonly (readonly number[])[]): Lines
{
    const starts = new Uint32Array(lines.length + 1);
    lines.forEach((line, n) => { starts[n + 1] = (starts[n] ?? 0) + line.length / 2; });
    const points = new Float32Array(2 * (starts[lines.length] ?? 0));
    lines.forEach((line, n) => { points.set(line, 2 * (starts[n] ?? 0)); });
    return { points, starts };
}

/** A depth's sign is searched for to this many metres, in at most this many steps. */
const search = { near: 0.1, steps: 12 } as const;

// How far along a stretch from water to land the depth is 0, by false position; the side that stays put counts for half each time, or the search would creep.
function shoreAlong(wet: number, dry: number, depthAt: (share: number) => number): number
{
    let [from, to, a, b] = [0, 1, wet, dry];
    let share = a / (a - b);
    for (let step = 0, last = 0; step < search.steps; step++)
    {
        const depth = depthAt(share);
        if (Math.abs(depth) < search.near) {break;}
        const side = Math.sign(depth);
        if (side > 0) {[from, a, b] = [share, depth, last > 0 ? b / 2 : b];}
        else {[to, b, a] = [share, depth, last < 0 ? a / 2 : a];}
        last = side;
        share = from + (to - from) * a / (a - b);
    }
    return share;
}

/**
 * The outlines of the water in a square of ground, `cells` by `cells` cells of `step` metres round
 * the middle; `depthAt` is the water's depth at a place in metres, negative on land.
 */
export function waterOutlines(cells: number, step: number, depthAt: (x: number, y: number) => number): Lines
{
    // One more row all round counts as land and closes what the edge cuts.
    const width = cells + 3;
    const half = cells * step / 2;
    const at = (n: number): number => (n - 1) * step - half;
    const depths = new Float64Array(width * width).fill(-1);
    for (let j = 1; j + 1 < width; j++) {for (let i = 1; i + 1 < width; i++) {depths[j * width + i] = depthAt(at(i), at(j));}}
    const inside = (n: number): boolean => n > 0 && n + 1 < width;

    // Every edge of the grid that a shore crosses leads to the next one along it: twice the number of its lower left point, one more for the edges that go up.
    const next = new Int32Array(2 * width * width).fill(-1);
    for (let j = 0; j + 1 < width; j++)
    {
        for (let i = 0; i + 1 < width; i++)
        {
            const k = j * width + i;
            const corners = [k, k + 1, k + width + 1, k + width].map(corner => depths[corner] ?? -1);
            const wet = corners.map(depth => depth > 0);
            if (wet.every(each => each === wet[0])) {continue;}
            // Round the cell from its lower side; where two corners across from each other are wet, the middle says whether they join.
            const edges = [2 * k, 2 * (k + 1) + 1, 2 * (k + width), 2 * k + 1];
            const joined = corners.reduce((total, depth) => total + depth, 0) > 0 ? 1 : 3;
            for (let n = 0; n < 4; n++)
            {
                if (!wet[n] || wet[(n + 1) % 4]) {continue;}
                let end = (n + joined) % 4;
                while (wet[end] || !wet[(end + 1) % 4]) {end = (end + joined) % 4;}
                next[edges[n] ?? 0] = edges[end] ?? 0;
            }
        }
    }

    const crossing = (edge: number): [number, number] =>
    {
        const k = edge >> 1;
        const [i, j, right, up] = [k % width, Math.floor(k / width), 1 - edge % 2, edge % 2];
        const turned = !((depths[k] ?? -1) > 0);
        const [wetI, wetJ, dryI, dryJ] = turned ? [i + right, j + up, i, j] : [i, j, i + right, j + up];
        const [x, y] = [at(wetI), at(wetJ)];
        if (!inside(dryI) || !inside(dryJ)) {return [x, y];}
        const [dx, dy] = [(dryI - wetI) * step, (dryJ - wetJ) * step];
        const share = shoreAlong(depths[wetJ * width + wetI] ?? 0, depths[dryJ * width + dryI] ?? 0, along => depthAt(x + along * dx, y + along * dy));
        return [x + share * dx, y + share * dy];
    };
    const rings: number[][] = [];
    for (let first = 0; first < next.length; first++)
    {
        const ring: number[] = [];
        for (let edge = first, after = next[edge] ?? -1; after >= 0; edge = after, after = next[edge] ?? -1)
        {
            ring.push(...crossing(edge));
            next[edge] = -1;
        }
        if (ring.length > 0) {rings.push(ring);}
    }
    return packLines(rings);
}
