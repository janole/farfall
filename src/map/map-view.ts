import type { Direction } from "../settlements/habitability.ts";
import { unit } from "../settlements/sites.ts";
import type { Planet } from "../system.ts";
import type { WorldVec } from "../world.ts";
import type { SheetNorth } from "./frame.ts";
import { northOn, onSheet, turnOn } from "./frame.ts";
import type { SheetAnswer, SheetQuestion } from "./map-worker.ts";
import type { MapSheet } from "./sheet.ts";

// What a map has to know in a frame: the sheet to draw, and where on it the ship is and how it is
// turned. A map draws its sheet once and then only moves and turns it. The next one, centred on the
// ship, is asked for before the map comes to the sheet's edge, one at a time, and the old one stays
// until it is there. The worker is handed in, so this runs in Node.

/** How a map uses its sheets. */
export interface SheetUse {
    /** How many times as far as the map shows a sheet reaches, 1 for a map that doesn't move. */
    over: number;
    /** The cells along a side of the grid water is looked for on. */
    cells: number;
}

/** A sheet with the ship on it. */
export interface MapView {
    sheet: MapSheet;
    /** How long the worker took to draw it up, in milliseconds. */
    milliseconds: number;
    /** Where the ship is, in metres right and up from the sheet's middle. */
    x: number;
    y: number;
    /** How far its nose is turned from the sheet's up, clockwise in radians. */
    turn: number;
    /** North at the ship. */
    north: SheetNorth;
}

/** A sheet reaching this many times further than a new one would is too coarse. */
const coarse = 2;
/** Shares of a distance too small to matter. */
const slack = 1e-6;

/** Whether a map needs another sheet: the ship is a distance from its middle, and the map shows the ground as far as `shown` round the ship, all in metres. */
export function needsSheet(reach: number, away: number, shown: number, over: number): boolean
{
    // Half the room round the map is left for the flight on while the next one is drawn up.
    return away + shown * (1 + over) / 2 > reach * (1 + slack) || reach > coarse * over * shown * (1 + slack);
}

/** Makes a map's view: call it each frame with the body below, the ship's place relative to its centre, the unit way its nose points and how far the map shows, in metres. Null until a sheet of the ground there has come. */
export function makeMapView(ask: (question: SheetQuestion) => Promise<SheetAnswer>, { over, cells }: SheetUse): (body: Planet, at: WorldVec, nose: Direction, shown: number) => MapView | null
{
    let latest: SheetAnswer & { body: Planet } | null = null;
    let asking = false;
    return (body, at, nose, shown) =>
    {
        const here = unit(at);
        const current = latest?.body === body ? latest : null;
        const [x, y] = current ? onSheet(current.sheet.frame, here) : [0, 0];
        const away = Math.hypot(x, y);
        if (!asking && body.terrain.kind !== "gas" && (!current || needsSheet(current.sheet.reach, away, shown, over)))
        {
            asking = true;
            void ask({ body: body.index, at, reach: over * shown, cells })
                .then(answer => { latest = { ...answer, body }; })
                .finally(() => { asking = false; });
        }
        if (!current || away > current.sheet.reach) {return null;}
        const { sheet, milliseconds } = current;
        return { sheet, milliseconds, x, y, turn: turnOn(sheet.frame, here, nose), north: northOn(sheet.frame, here, body.terrain.axis, shown) };
    };
}
