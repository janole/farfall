import { planets } from "./system.ts";
import type { PatchRequest } from "./terrain.ts";
import { buildPatch } from "./terrain.ts";

// Builds the planets' patches off the main thread, one request at a time, and hands the vertex arrays
// back without copying them. Bundled inline into the page so the game stays one file.

addEventListener("message", (event: MessageEvent<PatchRequest>) =>
{
    const body = planets[event.data.body];
    if (!body) {throw new Error(`No planet ${String(event.data.body)}.`);}
    const patch = buildPatch(body.terrain, event.data);
    postMessage(patch, { transfer: [patch.positions.buffer, patch.normals.buffer, patch.colours.buffer, patch.details.buffer, patch.water.buffer] });
});
