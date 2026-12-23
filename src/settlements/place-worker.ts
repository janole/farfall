import { planets } from "../system.ts";
import { heightAt } from "../terrain.ts";
import type { WorldVec } from "../world.ts";
import { layoutOf } from "./ground-chart.ts";
import { onPlanet, siteFrame } from "./layout.ts";
import type { Household } from "./names.ts";
import { householdsOf, padName, siteName } from "./names.ts";
import { settlementsOf } from "./settled.ts";
import type { Site, SiteKind } from "./sites.ts";
import { siteCells } from "./sites.ts";

// Answers src/settlements/places.ts off the main thread: which settlements lie round the ship and
// what they are called, where one's landing pad is, and who lives there. Laying a site out takes up
// to a second the first time, so it has a worker of its own.

/** A settlement with its name. */
export interface Place {
    site: Site;
    name: string;
}

/** A settlement's landing pad. */
export interface Pad {
    name: string;
    /** Its middle on the ground, relative to the planet's centre, in metres. */
    position: WorldVec;
    radius: number;
}

/** What can be asked about a body, by its index in src/system.ts's list of planets. */
export type PlaceQuestion =
    /** The settlements round a position relative to the body's centre, each kind within its own distance along the ground in metres. */
    | { ask: "places"; body: number; position: WorldVec; within: Partial<Record<SiteKind, number>> }
    | { ask: "pad"; body: number; site: Site }
    | { ask: "households"; body: number; site: Site; most: number };

/** The answer to each question. */
export interface PlaceAnswers {
    places: Place[];
    pad: Pad;
    households: Household[];
}

/** A question on its way; `id` comes back with the answer. */
export type PlaceQuery = PlaceQuestion & { id: number };

function answer(question: PlaceQuestion): PlaceAnswers[keyof PlaceAnswers]
{
    const terrain = planets[question.body]?.terrain;
    if (!terrain) {throw new Error(`No planet ${String(question.body)}.`);}
    const settled = settlementsOf(terrain);
    if (question.ask === "places")
    {
        const { position, within } = question;
        return siteCells(terrain.kind).flatMap(({ kinds }) => kinds).flatMap(kind => settled.map.sitesNear(position, within[kind] ?? 0, kind).filter(site => site.kind === kind))
            .map(site => ({ site, name: siteName(terrain, site) }));
    }
    const { site } = question;
    const layout = layoutOf(settled, site);
    if (question.ask === "households") {return householdsOf(terrain, site, layout, question.most);}
    const { middle, radius } = layout.pad;
    const [x, y, z] = onPlanet(siteFrame(site), middle, terrain.radius);
    const r = terrain.radius + heightAt(terrain, x, y, z, terrain.finestSpacing);
    return { name: padName(terrain, site), position: { x: x * r, y: y * r, z: z * r }, radius };
}

addEventListener("message", ({ data }: MessageEvent<PlaceQuery>) =>
{
    postMessage({ id: data.id, answer: answer(data) });
});
