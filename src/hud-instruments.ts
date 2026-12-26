import { features } from "./features.ts";
import { blendFlight } from "./hud-blend.ts";
import { radarPart, throttlePart } from "./hud-columns.ts";
import { headingPart } from "./hud-heading.ts";
import { hologramArc, hologramFlight, hologramStatus } from "./hud-hologram.ts";
import { mapParts } from "./hud-map.ts";
import { noticePart } from "./hud-notice.ts";
import type { HudPart } from "./hud-part.ts";
import { rallyFlight } from "./hud-rally.ts";
import { readoutsPart } from "./hud-readouts.ts";
import { scannerParts } from "./hud-scanner.ts";
import { bodyPart, climbPart, statePart } from "./hud-state.ts";
import { blendStatus, rallyStatus, statusPart } from "./hud-status.ts";
import { altitudePart, speedPart } from "./hud-tapes.ts";
import type { ArcPlace } from "./hud-trip.ts";
import { arcAtTop, tripPart, tripShade, tripWordPart } from "./hud-trip.ts";
import { weaponsPart } from "./hud-weapons.ts";
import { looks } from "./looks.ts";
import type { LookName } from "./palette.ts";

// Which instruments each look of the HUD has, the one place that knows. A look brings its own where
// it draws them differently and shares the rest: the scanner, the ground map, the arc of a trip, its words and the
// notices take what sets them apart from the look's data (src/looks.ts).

/** A look's instruments, each list from back to front. */
export interface Instruments
{
    /** What hardly ever changes, on a canvas of its own under the others; these may overlap. */
    backdrop: readonly HudPart[];
    parts: readonly HudPart[];
}

function mapOf(name: LookName): Instruments
{
    return features.groundMap ? mapParts(looks[name]) : { backdrop: [], parts: [] };
}

/** The weapons, the same in every look. */
const armament: readonly HudPart[] = features.combat ? [weaponsPart] : [];

/** The new looks' instruments: their own for the flight and the ship's state, the rest shared, with the arc of a trip at its place. */
function dressed(name: LookName, flight: Instruments, status: Instruments, arc: ArcPlace = arcAtTop): Instruments
{
    const scanner = scannerParts(looks[name], true);
    const map = mapOf(name);
    return {
        backdrop: [...flight.backdrop, ...features.combatHud ? [...scanner.backdrop, ...status.backdrop] : [], ...map.backdrop, tripShade(arc)],
        parts: [...flight.parts, ...features.combatHud ? [...scanner.parts, ...status.parts] : [], ...armament, ...map.parts, tripPart(arc), tripWordPart, noticePart(arc)],
    };
}

/** Every look's instruments. */
export const instruments: Readonly<Record<LookName, Instruments>> = {
    hologram: dressed("hologram", hologramFlight, hologramStatus, hologramArc),
    blend: dressed("blend", blendFlight, blendStatus),
    rally: dressed("rally", rallyFlight, rallyStatus),
    green: {
        backdrop: mapOf("green").backdrop,
        parts: [
            headingPart, speedPart, altitudePart, throttlePart, radarPart, statePart, climbPart, bodyPart, readoutsPart,
            ...features.combatHud ? [...scannerParts(looks.green, false).parts, statusPart] : [],
            ...armament,
            ...mapOf("green").parts,
            tripPart(arcAtTop), tripWordPart, noticePart(arcAtTop),
        ],
    },
};
