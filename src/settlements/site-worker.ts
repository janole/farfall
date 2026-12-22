import { planets } from "../system.ts";
import type { WorldVec } from "../world.ts";
import type { Site, SiteKind } from "./sites.ts";
import { makeSiteMap } from "./sites.ts";

// Answers site queries off the main thread, in a worker of its own so the ground's patches never
// wait for one.

/** A sitesNear query on one body; `id` comes back with the answer. */
export interface SiteQuery {
    id: number;
    /** The body's index in src/system.ts's list of planets. */
    body: number;
    position: WorldVec;
    distance: number;
    smallest?: SiteKind;
}

export interface SiteAnswer {
    id: number;
    sites: Site[];
    /** How long it took. */
    milliseconds: number;
}

const maps = planets.map(({ terrain }) => makeSiteMap(terrain));

addEventListener("message", (event: MessageEvent<SiteQuery>) =>
{
    const { id, body, position, distance, smallest } = event.data;
    const map = maps[body];
    if (!map) {throw new Error(`No planet ${String(body)}.`);}
    const start = performance.now();
    const sites = map.sitesNear(position, distance, smallest);
    const answer: SiteAnswer = { id, sites, milliseconds: performance.now() - start };
    postMessage(answer);
});
