import type { SurfaceKind } from "../terrain.ts";
import { faceCount } from "../terrain.ts";
import type { Site } from "./sites.ts";
import { isWorks, siteCells } from "./sites.ts";

// How a planet's lit sites lie in the texture the ground shader reads (src/settlements/night-lights.ts):
// one texel per cell of the site map, so a pixel finds the one site of each size that can light it
// with a single read. Each size has rows of its own, its six faces side by side. A site stays clear
// of its cell's edge, so its light needs no look at the cells around it. Pure, so it runs in the
// worker and in Node.

/** Where one size of site lies in the texture. */
export interface LightGrid {
    /** Cells along a face's side. */
    perFace: number;
    /** The texture row its cells start at. */
    row: number;
}

/** The texture's size, and its grids, the biggest sites first. */
export interface LightLayout {
    width: number;
    height: number;
    grids: readonly LightGrid[];
}

/** How a kind of body's lights lie in its texture. */
export function lightLayout(kind: SurfaceKind): LightLayout
{
    let height = 0;
    const grids = siteCells(kind).map(({ perFace }) =>
    {
        const row = height;
        height += perFace;
        return { perFace, row };
    });
    return { width: faceCount * Math.max(...grids.map(({ perFace }) => perFace)), height, grids };
}

/** Numbers per site in a list of lights: its column and row, then its texel. */
export const lightStride = 6;
/** What a silent site's society is raised by in its texel. */
export const silentFrom = 8;
/** And what that of works is, whose single lights are lamps and windows of their own (src/industry/). */
export const worksFrom = 16;

/**
 * The sites that are lit, `lightStride` numbers each: the texel's column and row, the site's place
 * from the middle of its cell (-0.5 to 0.5 each way), its radius in metres, and its society, raised
 * by `silentFrom` where everything runs and nobody is home and by `worksFrom` for works. Abandoned sites are dark and left out.
 */
export function lightsOf(kind: SurfaceKind, sites: readonly Site[]): Float32Array
{
    const cells = siteCells(kind);
    const { grids } = lightLayout(kind);
    return Float32Array.from(sites.filter(({ state }) => state !== "abandoned").flatMap(site =>
    {
        const { perFace, row } = grids[cells.findIndex(({ kinds }) => kinds.includes(site.kind))] as LightGrid;
        const [s, t] = [site.across[0] * perFace, site.across[1] * perFace];
        const [i, j] = [Math.floor(s), Math.floor(t)];
        return [site.face * perFace + i, row + j, s - i - 0.5, t - j - 0.5, site.radius, site.society + (site.state === "silent" ? silentFrom : 0) + (isWorks(site.kind) ? worksFrom : 0)];
    }));
}
