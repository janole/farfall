import type { PatchRequest } from "./terrain.ts";
import { buildPatch } from "./terrain.ts";

// Builds planet patches off the main thread, one request at a time, and hands the vertex arrays
// back without copying them. Bundled inline into the page so the game stays one file.

addEventListener("message", (event: MessageEvent<PatchRequest>) =>
{
    const patch = buildPatch(event.data);
    postMessage(patch, { transfer: [patch.positions.buffer, patch.normals.buffer, patch.colours.buffer] });
});
