import type { GroundAnswer, GroundRequest } from "./ground-worker.ts";
import { buildTile } from "./scatter/tiles.ts";
import type { Planet } from "./system.ts";
import { planets } from "./system.ts";
import { buildPatch } from "./terrain.ts";
import { sampleFooting } from "./walking/footing.ts";

// Builds the planets' patches, scatter tiles and the ground under a walker off the main thread, one request at a time, and
// hands their arrays back without copying them.

function bodyAt(index: number): Planet
{
    const body = planets[index];
    if (!body) {throw new Error(`No planet ${String(index)}.`);}
    return body;
}

addEventListener("message", ({ data }: MessageEvent<GroundRequest>) =>
{
    if ("footing" in data)
    {
        const footing = sampleFooting(bodyAt(data.footing.body).terrain, data.footing);
        postMessage({ footing } satisfies GroundAnswer, { transfer: [footing.heights.buffer, footing.depths.buffer] });
        return;
    }
    if ("tile" in data)
    {
        const tile = buildTile(bodyAt(data.tile.body).terrain, data.tile);
        postMessage({ tile } satisfies GroundAnswer, { transfer: [tile.objects.buffer] });
        return;
    }
    const patch = buildPatch(bodyAt(data.patch.body).terrain, data.patch);
    const { positions, normals, tilts, colours, climate, details, water, warps } = patch;
    postMessage({ patch } satisfies GroundAnswer, { transfer: [positions, normals, colours, climate, details, water, warps, ...tilts ? [tilts] : []].map(array => array.buffer) });
});
