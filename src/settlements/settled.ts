import { features } from "../features.ts";
import type { Groundwork } from "../groundwork.ts";
import type { Terrain } from "../terrain.ts";
import { siteGroundwork } from "./ground-prep.ts";
import type { RoadNet } from "./road-net.ts";
import { makeRoadNet } from "./road-net.ts";
import type { RoadWorks } from "./road-works.ts";
import { roadWorks } from "./road-works.ts";
import type { SiteMap } from "./sites.ts";
import { makeSiteMap } from "./sites.ts";

// One planet's settlements as the ground knows them: its site map, the sites' land, and with the
// `roads` feature the roads between them and their beds. Kept once per planet in each thread, so
// whoever asks shares what has been worked out. Pure, so it runs in the workers and in Node.

/** What people have made of a planet. */
export interface Settled {
    map: SiteMap;
    /** The ground with the sites' land levelled and no roads. */
    prepared: Terrain;
    /** Null without the `roads` feature. */
    roads: { net: RoadNet; works: RoadWorks } | null;
    /** Everything that is levelled: the sites' land, then the roads across it. */
    groundwork: Groundwork;
}

const settled = new WeakMap<Terrain, Settled>();

/** A planet's settlements; the same object for the same terrain. */
export function settlementsOf(terrain: Terrain): Settled
{
    let known = settled.get(terrain);
    if (!known)
    {
        const map = makeSiteMap(terrain);
        const lands = siteGroundwork(terrain, map);
        const prepared: Terrain = { ...terrain, groundwork: lands };
        const net = features.roads ? makeRoadNet(prepared, map) : null;
        const roads = net && { net, works: roadWorks(terrain, net) };
        const groundwork: Groundwork = roads ? { worksIn: (square, spacing) => [...lands.worksIn(square, spacing), ...roads.works.worksIn(square, spacing)] } : lands;
        known = { map, prepared, roads, groundwork };
        settled.set(terrain, known);
    }
    return known;
}
