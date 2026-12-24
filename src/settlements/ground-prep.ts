import type { Earthwork, Groundwork, Hold } from "../groundwork.ts";
import { shownBy } from "../groundwork.ts";
import type { Terrain } from "../terrain.ts";
import { lakeDistance, landHeight, smoothRise, smoothstep } from "../terrain.ts";
import type { Direction } from "./habitability.ts";
import { tangents } from "./habitability.ts";
import type { Site, SiteMap } from "./sites.ts";
import { isWorks, siteCells, siteRoom } from "./sites.ts";

// The ground settlements stand on. A site smooths its land rather than flattening it: the broad
// rises and dips stay, so a town on a slope is still on a slope, and everything too small to build
// streets over goes. In the very middle the ground is level, at the height the site was placed at.
// Hillsides too steep to build on and the shores of lakes keep their shape, and past the edge the land runs out into the
// natural ground.
//
// The smooth land is a cubic B-spline over a small grid of the natural ground's heights, with the
// site's share of the ground as a second value on the same grid. Both are smooth and their slopes
// exact, so nothing shows where they fade out. A site's land ends inside its own cell of the site
// map, so a point only asks the cells it lies in. Pure, so it runs in the worker and in Node.

/** How far a site's land reaches, in its own radii, and how far that of works does, where the forest comes up to the fence; bigger sites keep smaller ones further off than that. */
const landReach = 2;
const worksReach = 1.5;
/** The spline's grid: the metres between its nodes where that gives a number of steps from the middle to the edge within these limits. */
const grid = { step: 500, fewest: 9, most: 24 } as const;
/** A cubic B-spline's node reaches two steps each way, so this many along the diagonal. */
const nodeReach = 2 * Math.SQRT2;
/** The share of the reach left for nodes that is levelled in full. */
const wholeWithin = 0.55;
/** Smoothed ground this steep, in metres per metre, starts to keep its natural shape, and keeps all of it. */
const tooSteep = [0.18, 0.4] as const;
/** Ground this near a lake, in the lake's radii, keeps its natural shape, and has given it up wholly at the second number: a smooth one would leave the lake a perfect circle. */
const shore = [1.2, 1.7] as const;
/** The level middle's radius as a share of the site's, its limits in metres, and how wide its bank down or up to the rest is: a share of its radius, but at least so many metres. */
const middle = { share: 0.2, least: 30, most: 300, bank: 1.5, leastBank: 90 } as const;
/** Works stand on one level nearly out to their radius, so their middle is wider and its bank a smaller share of it. */
const worksMiddle = { ...middle, share: 0.9, most: 500, bank: 0.45 } as const;
/** Sites' land kept worked out per size of site. */
const landsKept = 512;

// The four weights of a uniform cubic B-spline at t between two nodes, and their slopes per step.
function splineWeights(t: number, weights: Float64Array, slopes: Float64Array): void
{
    const s = 1 - t;
    weights[0] = s * s * s / 6;
    weights[1] = (3 * t * t * t - 6 * t * t + 4) / 6;
    weights[2] = (3 * s * s * s - 6 * s * s + 4) / 6;
    weights[3] = t * t * t / 6;
    slopes[0] = -s * s / 2;
    slopes[1] = (3 * t * t - 4 * t) / 2;
    slopes[2] = (4 * s - 3 * s * s) / 2;
    slopes[3] = t * t / 2;
}

const [alongU, alongV, slopesU, slopesV] = [new Float64Array(4), new Float64Array(4), new Float64Array(4), new Float64Array(4)];

/** A site's land on a planet's natural ground, reaching at most `room` metres from its middle. */
export function landOf(natural: Terrain, site: Site, room: number): Earthwork
{
    const { radius } = natural;
    const { x: cx, y: cy, z: cz } = site.centre;
    const distance = Math.hypot(cx, cy, cz);
    const centre: Direction = [cx / distance, cy / distance, cz / distance];
    const [east, north] = tangents(centre);
    // The land is levelled before the lakes are cut into it, so it goes by the ground without them.
    const ground = landHeight(natural, ...centre, natural.finestSpacing);
    const reach = Math.min((isWorks(site.kind) ? worksReach : landReach) * site.radius, room);
    const steps = Math.min(grid.most, Math.max(grid.fewest, Math.round(reach / grid.step)));
    const step = reach / steps;
    // One more node on every side, for the points near the edge.
    const [first, width] = [-steps - 1, 2 * steps + 3];

    const place = (i: number, j: number): Direction =>
    {
        const [a, b] = [(first + i) * step / radius, (first + j) * step / radius];
        const c = Math.sqrt(1 - a * a - b * b);
        return [c * centre[0] + a * east[0] + b * north[0], c * centre[1] + a * east[1] + b * north[1], c * centre[2] + a * east[2] + b * north[2]];
    };
    const heights = new Float64Array(width * width).fill(ground);
    for (let j = 0; j < width; j++)
    {
        for (let i = 0; i < width; i++)
        {
            if (Math.hypot(first + i, first + j) * step <= reach + step) {heights[j * width + i] = landHeight(natural, ...place(i, j), step);}
        }
    }
    // Placed on a crest or in a dip the middle stands off the smooth land, so the land comes to meet it, evenly over the whole site.
    const { share: flatShare, least, most, bank, leastBank } = isWorks(site.kind) ? worksMiddle : middle;
    const flat = Math.min(most, Math.max(least, flatShare * site.radius));
    const flatEnd = flat + Math.max(leastBank, bank * flat);
    const node = steps + 1;
    let smooth = 0;
    for (const [j, a] of [1, 4, 1].entries())
    {
        for (const [i, b] of [1, 4, 1].entries()) {smooth += a * b / 36 * (heights[(node + j - 1) * width + node + i - 1] ?? 0);}
    }
    for (let j = 0; j < width; j++)
    {
        for (let i = 0; i < width; i++) {heights[j * width + i] = (heights[j * width + i] ?? 0) + (ground - smooth) * (1 - smoothstep(0, reach, Math.hypot(first + i, first + j) * step));}
    }
    const shares = new Float64Array(width * width);
    const edge = reach - nodeReach * step;
    for (let j = 1; j < width - 1; j++)
    {
        for (let i = 1; i < width - 1; i++)
        {
            const out = Math.hypot(first + i, first + j) * step;
            if (out >= edge) {continue;}
            const at = (di: number, dj: number): number => heights[(j + dj) * width + i + di] ?? 0;
            const steep = Math.hypot(at(1, 0) - at(-1, 0), at(0, 1) - at(0, -1)) / (2 * step);
            shares[j * width + i] = (1 - smoothstep(wholeWithin * edge, edge, out)) * (1 - smoothstep(...tooSteep, steep)) * smoothstep(...shore, lakeDistance(natural, ...place(i, j)));
        }
    }

    function at(x: number, y: number, z: number, out: Hold): boolean
    {
        const u = radius * (x * east[0] + y * east[1] + z * east[2]);
        const v = radius * (x * north[0] + y * north[1] + z * north[2]);
        const away = Math.hypot(u, v);
        if (away >= reach) {return false;}
        const [i, j] = [Math.floor(u / step), Math.floor(v / step)];
        splineWeights(u / step - i, alongU, slopesU);
        splineWeights(v / step - j, alongV, slopesV);
        let [height, heightU, heightV, share, shareU, shareV] = [0, 0, 0, 0, 0, 0];
        for (let n = 0; n < 4; n++)
        {
            const row = (j - 1 + n - first) * width + i - 1 - first;
            let [h, hu, s, su] = [0, 0, 0, 0];
            for (let m = 0; m < 4; m++)
            {
                const [weight, slope, nodeHeight, nodeShare] = [alongU[m] ?? 0, slopesU[m] ?? 0, heights[row + m] ?? 0, shares[row + m] ?? 0];
                h += weight * nodeHeight;
                hu += slope * nodeHeight;
                s += weight * nodeShare;
                su += slope * nodeShare;
            }
            const [weight, slope] = [alongV[n] ?? 0, slopesV[n] ?? 0];
            height += weight * h;
            heightU += weight * hu;
            heightV += slope * h;
            share += weight * s;
            shareU += weight * su;
            shareV += slope * s;
        }
        [heightU, heightV, shareU, shareV] = [heightU / step, heightV / step, shareU / step, shareV / step];

        // The level middle holds whatever the grid says there.
        if (away < flatEnd)
        {
            const level = 1 - smoothstep(flat, flatEnd, away);
            const fall = away > 0 ? -smoothRise(flat, flatEnd, away) / away : 0;
            const [levelU, levelV] = [fall * u, fall * v];
            heightU = (1 - level) * heightU + (ground - height) * levelU;
            heightV = (1 - level) * heightV + (ground - height) * levelV;
            height += level * (ground - height);
            shareU = (1 - level) * shareU + (1 - share) * levelU;
            shareV = (1 - level) * shareV + (1 - share) * levelV;
            share += level * (1 - share);
        }
        if (share <= 0) {return false;}
        out.share = share;
        out.height = height;
        for (const c of [0, 1, 2] as const)
        {
            out.shareSlope[c] = shareU * east[c] + shareV * north[c];
            out.heightSlope[c] = heightU * east[c] + heightV * north[c];
        }
        return true;
    }

    return { span: site.radius, at };
}

/** The land of all of a planet's settlements, worked out cell by cell as it is asked for. */
export function siteGroundwork(terrain: Terrain, map: SiteMap): Groundwork
{
    const natural: Terrain = { ...terrain, groundwork: null };
    const tiers = siteCells(terrain.kind).map(({ perFace, largest }, tier) => ({ tier, perFace, largest, level: Math.log2(perFace), lands: new Map<number, Earthwork | null>() }));

    return {
        worksIn: ({ face, level, x, y }, spacing) =>
        {
            const found: Earthwork[] = [];
            for (const { tier, perFace, largest, level: cellLevel, lands } of tiers)
            {
                // A patch wider than a cell has its vertices too far apart to show the cell's site.
                if (level < cellLevel || shownBy(largest, spacing) <= 0) {continue;}
                const [i, j] = [x >> (level - cellLevel), y >> (level - cellLevel)];
                const key = (face * perFace + j) * perFace + i;
                let land = lands.get(key);
                if (land === undefined)
                {
                    const site = map.siteInCell(tier, face, i, j);
                    land = site ? landOf(natural, site, siteRoom(terrain.radius, perFace)) : null;
                    if (lands.size >= landsKept) {lands.clear();}
                    lands.set(key, land);
                }
                if (land) {found.push(land);}
            }
            return found;
        },
    };
}
