import { landable } from "../system.ts";
import type { SurfaceKind } from "../terrain.ts";
import { faceCount } from "../terrain.ts";
import type { WorldVec } from "../world.ts";
import { lightsOf } from "./light-map.ts";
import type { Site, SiteKind, SiteMap } from "./sites.ts";
import { makeSiteMap, smallestAfar } from "./sites.ts";

// Answers site queries off the main thread, in a worker of its own so the ground's patches never
// wait for one: sites round a place, or a body's lights for src/settlements/night-lights.ts.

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

/** Asks for the lit sites of a body: the small ones of one face, or the big ones of all faces for null. */
export interface LightQuery {
    body: number;
    face: number | null;
}

export interface LightAnswer extends LightQuery {
    /** As `lightsOf` lists them. */
    lights: Float32Array;
    /** How long it took. */
    milliseconds: number;
}

const maps = landable.map(({ terrain }) => makeSiteMap(terrain));

function answerSites(map: SiteMap, { id, position, distance, smallest }: SiteQuery): void
{
    const start = performance.now();
    const sites = map.sitesNear(position, distance, smallest);
    postMessage({ id, sites, milliseconds: performance.now() - start } satisfies SiteAnswer);
}

function answerLights(map: SiteMap, { body, face }: LightQuery, kind: SurfaceKind): void
{
    const start = performance.now();
    const afar = smallestAfar(kind);
    const on = (side: number, smallest?: SiteKind): Site[] => map.sitesInPatch({ face: side, level: 0, x: 0, y: 0 }, smallest);
    // The big sites come first in a whole face's answer.
    const sites = face === null
        ? Array.from({ length: faceCount }, (_, side) => on(side, afar)).flat()
        : on(face).slice(on(face, afar).length);
    const lights = lightsOf(kind, sites);
    postMessage({ body, face, lights, milliseconds: performance.now() - start } satisfies LightAnswer, { transfer: [lights.buffer] });
}

addEventListener("message", ({ data }: MessageEvent<SiteQuery | LightQuery>) =>
{
    const [map, planet] = [maps[data.body], landable[data.body]];
    if (!map || !planet) {throw new Error(`No planet ${String(data.body)}.`);}
    if ("face" in data) {answerLights(map, data, planet.terrain.kind);}
    else {answerSites(map, data);}
});
