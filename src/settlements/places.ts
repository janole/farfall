import { Vector3 } from "three/webgpu";

import { features } from "../features.ts";
import type { Ship } from "../flight.ts";
import { heightAboveGround, referenceBody } from "../flight.ts";
import { toScene } from "../origin.ts";
import type { Planet } from "../system.ts";
import { relative } from "../system.ts";
import type { WorldVec } from "../world.ts";
import type { Household } from "./names.ts";
import { pickPlace } from "./place-pick.ts";
import type { Pad, Place, PlaceAnswers, PlaceQuery, PlaceQuestion } from "./place-worker.ts";
import PlaceWorker from "./place-worker.ts?worker";
import type { SiteKind, SiteState } from "./sites.ts";

// The named settlements round the ship, the `placeNames` feature: which are near enough to show,
// which one the pilot means (src/settlements/place-pick.ts), and that one's landing pad once the
// ship comes near. src/hud-places.ts and the scanner draw them. The worker is asked as the ship
// moves on, one question of each sort at a time.

/** Something with a name on the ground, as the HUD sees it. */
export interface PlaceMark {
    name: string;
    kind: SiteKind | "landing pad";
    /** Relative to the camera, in metres. */
    position: Vector3;
    /** From the ship, in metres. */
    distance: number;
    radius: number;
}

/** What the HUD shows of the settlements round the ship. */
export interface PlacesView {
    /** The settlement the pilot means, and its landing pad once that is what is flown to. */
    picked: PlaceMark;
    pad: PlaceMark | null;
    /** The others in sight, bigger kinds first, then the nearest. */
    others: readonly PlaceMark[];
}

/** A settlement as the checks see it. */
export interface PlaceInfo {
    id: number;
    name: string;
    kind: SiteKind;
    state: SiteState;
    society: number;
    distance: number;
}

/** How far away each kind is shown, in metres; big ones first. */
const shownWithin: Record<SiteKind, number> = { city: 300_000, town: 40_000, outpost: 60_000, hamlet: 12_000, farm: 8000 };
const kinds = Object.keys(shownWithin) as SiteKind[];
/** Places are asked for this much further out, in metres, and again once the ship has moved most of that. */
const ahead = { margin: 5000, step: 4000 } as const;
/** The pad is asked for within this distance of a site's edge, and takes over from the site within this distance of itself, in metres. */
const padAsked = 15_000;
const padShown = 3000;
/** Ground above the radius hides places a little beyond the sphere's horizon only, in metres. */
const beyondHorizon = 2000;

let worker: Worker | null = null;
let nextId = 0;
const open = new Map<number, (answer: unknown) => void>();

function ask<Q extends PlaceQuestion>(question: Q): Promise<PlaceAnswers[Q["ask"]]>
{
    if (!worker)
    {
        worker = new PlaceWorker({ name: location.search });
        worker.addEventListener("message", ({ data }: MessageEvent<{ id: number; answer: unknown }>) =>
        {
            open.get(data.id)?.(data.answer);
            open.delete(data.id);
        });
    }
    const id = nextId++;
    const answered = new Promise<PlaceAnswers[Q["ask"]]>(resolve => { open.set(id, resolve as (answer: unknown) => void); });
    worker.postMessage({ ...question, id } satisfies PlaceQuery);
    return answered;
}

/** The places last asked for: round where, on which body. */
let around: { body: Planet; at: WorldVec; places: Place[] } | null = null;
let asking = false;
let picked: number | null = null;
/** The pad of one site; `pad` is null until the worker has answered. */
let landing: { site: number; pad: Pad | null } | null = null;

const nose = new Vector3();
const way = new Vector3();

function gap(a: WorldVec, b: WorldVec): number
{
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function worldOf({ position }: Planet, { x, y, z }: WorldVec): WorldVec
{
    return { x: position.x + x, y: position.y + y, z: position.z + z };
}

// Asks for the places round the ship once it has moved on or changed bodies.
function look(body: Planet, at: WorldVec): void
{
    if (asking || around?.body === body && gap(around.at, at) < ahead.step) {return;}
    asking = true;
    const within = Object.fromEntries(kinds.map(kind => [kind, shownWithin[kind] + ahead.margin]));
    void ask({ ask: "places", body: body.index, position: at, within }).then(places =>
    {
        around = { body, at, places };
        asking = false;
    });
}

function padOf(body: Planet, { site }: Place): Pad | null
{
    if (landing?.site !== site.id)
    {
        const asked: NonNullable<typeof landing> = { site: site.id, pad: null };
        landing = asked;
        void ask({ ask: "pad", body: body.index, site }).then(pad => { asked.pad = pad; });
    }
    return landing.pad;
}

/** What to show of the settlements round a ship's drawn pose; null when there are none. Call once per frame after the camera is placed. */
export function updatePlaces(ship: Ship): PlacesView | null
{
    if (!features.settlements || !features.placeNames) {return null;}
    const body = referenceBody();
    const at = relative(body, ship.position);
    if (heightAboveGround(ship.position) > shownWithin.city) {return null;}
    look(body, at);
    if (around?.body !== body) {return null;}

    const sight = (r: number): number => Math.sqrt(Math.max(r * r - body.radius * body.radius, 0));
    const horizon = sight(Math.hypot(at.x, at.y, at.z)) + beyondHorizon;
    nose.set(0, 0, -1).applyQuaternion(ship.orientation);
    const near = around.places.flatMap(place =>
    {
        const { id, kind, centre, radius } = place.site;
        const distance = gap(centre, at);
        if (distance > shownWithin[kind] || distance > horizon + sight(Math.hypot(centre.x, centre.y, centre.z))) {return [];}
        const angle = way.set(centre.x - at.x, centre.y - at.y, centre.z - at.z).angleTo(nose);
        return [{ place, id, kind, radius, distance, angle }];
    });
    picked = pickPlace(near, picked);
    const chosen = near.find(({ id }) => id === picked);
    if (!chosen) {return null;}

    const mark = ({ place: { site, name }, distance }: typeof chosen): PlaceMark => ({ name, kind: site.kind, position: toScene(worldOf(body, site.centre)), distance, radius: site.radius });
    const pad = chosen.distance < chosen.radius + padAsked ? padOf(body, chosen.place) : null;
    const padAway = pad ? gap(pad.position, at) : Infinity;
    return {
        picked: mark(chosen),
        pad: pad && padAway < padShown ? { name: pad.name, kind: "landing pad", position: toScene(worldOf(body, pad.position)), distance: padAway, radius: pad.radius } : null,
        others: near.filter(({ id }) => id !== picked).sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.distance - b.distance).map(mark),
    };
}

/** Every settlement the checks have listed, so they can be asked about by id. */
const listed = new Map<number, { body: Planet; place: Place }>();

function listedPlace(id: number): { body: Planet; place: Place }
{
    const known = listed.get(id);
    if (!known) {throw new Error(`No settlement ${String(id)} has been listed.`);}
    return known;
}

/** Lists the settlements within a distance along the ground of a world position on the reference body, nearest first, for the checks; only the given kinds. */
export async function listPlaces(position: WorldVec, distance: number, only: readonly SiteKind[] = kinds): Promise<PlaceInfo[]>
{
    const body = referenceBody();
    const at = relative(body, position);
    const places = await ask({ ask: "places", body: body.index, position: at, within: Object.fromEntries(only.map(kind => [kind, distance])) });
    for (const place of places) {listed.set(place.site.id, { body, place });}
    return places.map(({ name, site: { id, kind, state, society, centre } }) => ({ id, name, kind, state, society, distance: gap(centre, at) })).sort((a, b) => a.distance - b.distance);
}

/** The world positions of a listed settlement's middle and of its landing pad, for the checks. */
export async function findPlace(id: number): Promise<{ body: Planet; middle: WorldVec; pad: WorldVec }>
{
    const { body, place: { site } } = listedPlace(id);
    const { position } = await ask({ ask: "pad", body: body.index, site });
    return { body, middle: worldOf(body, site.centre), pad: worldOf(body, position) };
}

/** Up to a number of the households of a listed settlement, for the checks. */
export async function listHouseholds(id: number, most: number): Promise<Household[]>
{
    const { body, place: { site } } = listedPlace(id);
    return ask({ ask: "households", body: body.index, site, most });
}
