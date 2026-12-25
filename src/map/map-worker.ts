import type { Answered, Numbered } from "../ask-worker.ts";
import { planets } from "../system.ts";
import type { MapSheet, SheetGround } from "./sheet.ts";
import { mapSheet } from "./sheet.ts";

// Draws up the sheets of the maps (src/map/sheet.ts) off the main thread. The first one over new
// ground takes about as long as laying out a city, so it has a worker of its own rather than hold
// up the names on the HUD, which come from src/settlements/place-worker.ts.

/** Asks for the sheet of some ground on a body, by its index in src/system.ts's list of planets. */
export interface SheetQuestion extends SheetGround {
    body: number;
}

/** The sheet, and how long it took, in milliseconds. */
export interface SheetAnswer {
    sheet: MapSheet;
    milliseconds: number;
}

addEventListener("message", ({ data: { id, body, ...ground } }: MessageEvent<Numbered<SheetQuestion>>) =>
{
    const planet = planets[body];
    if (!planet) {throw new Error(`No planet ${String(body)}.`);}
    const start = performance.now();
    const sheet = mapSheet(planet.terrain, ground);
    const buffers = [sheet.highways, sheet.lanes, sheet.water].flatMap(({ points, starts }) => [points.buffer, starts.buffer]);
    postMessage({ id, answer: { sheet, milliseconds: performance.now() - start } } satisfies Answered<SheetAnswer>, { transfer: buffers });
});
