import PlanetWorker from "./planet-worker.ts?worker";
import type { TileData, TileRequest } from "./scatter/tiles.ts";
import type { PatchData, PatchRequest } from "./terrain.ts";
import type { Footing, FootingRequest } from "./walking/footing.ts";

// The one worker that works out the ground: the planets' patches for src/planet.ts and the tiles of
// what lies on them for src/scatter/scatter.ts, and the ground under a walker for src/walking/. They share it, as working out the roads and levelled
// land of a region is what takes long and both need the same. It answers in the order it was asked.

/** What the worker is asked for. */
export type GroundRequest = { patch: PatchRequest } | { tile: TileRequest } | { footing: FootingRequest };
/** What it answers. */
export type GroundAnswer = { patch: PatchData } | { tile: TileData } | { footing: Footing };

const worker = new PlanetWorker({ name: location.search });

/** Asks for a patch. */
export function requestPatch(patch: PatchRequest): void
{
    worker.postMessage({ patch } satisfies GroundRequest);
}

/** Asks for a scatter tile. */
export function requestTile(tile: TileRequest): void
{
    worker.postMessage({ tile } satisfies GroundRequest);
}

/** Asks for a square of ground to walk on. */
export function requestFooting(footing: FootingRequest): void
{
    worker.postMessage({ footing } satisfies GroundRequest);
}

function listen(take: (answer: GroundAnswer) => void): void
{
    worker.addEventListener("message", (event: MessageEvent<GroundAnswer>) => { take(event.data); });
}

/** Hands every built patch over. */
export function onPatch(take: (patch: PatchData) => void): void
{
    listen(answer => { if ("patch" in answer) {take(answer.patch);} });
}

/** Hands every built scatter tile over. */
export function onTile(take: (tile: TileData) => void): void
{
    listen(answer => { if ("tile" in answer) {take(answer.tile);} });
}

/** Hands every square of ground to walk on over. */
export function onFooting(take: (footing: Footing) => void): void
{
    listen(answer => { if ("footing" in answer) {take(answer.footing);} });
}
