import PlanetWorker from "./planet-worker.ts?worker";
import type { TileData, TileRequest } from "./scatter/tiles.ts";
import type { PatchData, PatchRequest } from "./terrain.ts";

// The one worker that works out the ground: the planets' patches for src/planet.ts and the tiles of
// what lies on them for src/scatter/scatter.ts. They share it, as working out the roads and levelled
// land of a region is what takes long and both need the same. It answers in the order it was asked.

/** What the worker is asked for. */
export type GroundRequest = { patch: PatchRequest } | { tile: TileRequest };
/** What it answers. */
export type GroundAnswer = { patch: PatchData } | { tile: TileData };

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
