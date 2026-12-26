import type { WeaponsView } from "./combat/combat.ts";
import type { FlightReadings } from "./hud-flight.ts";
import type { GroundView } from "./hud-map.ts";
import type { HudMode } from "./hud-modes.ts";
import type { ScannerView } from "./hud-scanner.ts";
import type { HudPen } from "./looks.ts";
import type { HudSize } from "./stillpine/hud-canvas.ts";
import type { TripView } from "./trip.ts";
import type { OwnVitals } from "./vitals.ts";

// The one seam instruments with a fixed place on the HUD enter through. A part lives in its own
// module, exports a `HudPart` and is listed in src/hud-instruments.ts for the looks that have it; src/hud-layer.ts places it and
// redraws it only when what it shows has changed. Parts should not overlap: each one wipes its own
// box before drawing, and whatever reaches into it is drawn again as well. Only the ones on the backdrop,
// which hardly ever change, may. Marks that follow something in the world are not parts. Adapted from
// Stillpine's src/hud-part.ts (7853cb1) by the same author.

/** What a part sees each frame. */
export interface HudFrame {
    mode: HudMode;
    /** The time in milliseconds, for what blinks or fades. */
    now: number;
    flight: FlightReadings;
    /** What the scanner has in view. */
    scanner: ScannerView;
    /** The ground below for the map, or null while there is none to show. */
    ground: GroundView | null;
    vitals: Readonly<OwnVitals>;
    /** The ship's weapons, or null where they don't work. */
    weapons: WeaponsView | null;
    /** The climb to space or landing the ship is on. */
    trip: TripView;
    /** Whether the player asked for less motion. */
    calm: boolean;
    /** How far the instruments have swept in since the start, from 0 to 1. */
    sweep: number;
    /** The latest notice and when it was given, on the same clock as `now`. */
    notice: { text: string; at: number };
}

/** A built part, keeping what it last read. Lengths are in HUD units from its origin, y down. */
export interface HudDrawing {
    /** Where the origin sits in a window measured in HUD units. */
    origin: (size: HudSize) => readonly [x: number, y: number];
    /** What it is scaled by in a window measured in HUD units, 1 without. */
    scale?: (size: HudSize) => number;
    /** Everything it draws lies in here, dark edges included. It may follow what was last read, to stay clear of others while it shows less. */
    box: readonly [left: number, top: number, right: number, bottom: number];
    /** Works out what to show and returns it as text, or undefined to hide; a different text redraws the part. */
    read: (frame: HudFrame) => string | undefined;
    /** Draws what was last read. */
    draw: (pen: HudPen) => void;
}

/** One replaceable part of the HUD. */
export interface HudPart {
    /** What the checks call it. */
    name: string;
    create: () => HudDrawing;
}
