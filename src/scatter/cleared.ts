import { features } from "../features.ts";
import type { GroundSquare } from "../groundwork.ts";
import { fieldReach } from "../settlements/layout.ts";
import { settlementsOf } from "../settlements/settled.ts";
import type { Site } from "../settlements/sites.ts";
import { angleBetween, siteCells, siteRoom, unit } from "../settlements/sites.ts";
import type { Terrain } from "../terrain.ts";
import { smoothstep } from "../terrain.ts";

// The land people have cleared to live on and to farm: a settlement's blocks and the fields round
// it. Unlike levelled land it goes as far as the fields do, over ground that kept its shape. Pure,
// so it runs in the worker and in Node.

/** Clearing thins out over these shares of the way to the last field. */
const edge = [0.85, 1.1] as const;

/** How cleared the ground is at unit directions within a square, 0 to 1. */
export function clearedLand(terrain: Terrain, { face, level, x, y }: GroundSquare): (at: readonly [number, number, number]) => number
{
    if (!features.settlements) {return () => 0;}
    const { map } = settlementsOf(terrain);
    const sites: { site: Site; reach: number }[] = [];
    siteCells(terrain.kind).forEach(({ perFace }, tier) =>
    {
        // A site and its fields end inside their own cell, so only the cells under the square count.
        const cells = perFace / 2 ** level;
        const room = siteRoom(terrain.radius, perFace);
        for (let j = Math.floor(y * cells); j < (y + 1) * cells; j++)
        {
            for (let i = Math.floor(x * cells); i < (x + 1) * cells; i++)
            {
                const site = map.siteInCell(tier, face, i, j);
                if (site) {sites.push({ site, reach: fieldReach(site, room) });}
            }
        }
    });
    const middles = sites.map(({ site, reach }) => ({ middle: unit(site.centre), reach: reach / terrain.radius }));
    return at => middles.reduce((most, { middle, reach }) => Math.max(most, 1 - smoothstep(edge[0] * reach, edge[1] * reach, angleBetween(middle, [...at]))), 0);
}
