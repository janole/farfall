import type { Terrain } from "./terrain.ts";
import { fieldAt, smoothstep } from "./terrain.ts";

// How a forest varies from place to place on the home planet: glades, stands of one age with giants
// in the old ones, and the tone their leaves have in common. The trees stand and grow by it
// (src/scatter/trees.ts), and the worker hands it to the ground, which stands for the trees where
// they are too far to draw, so both show the same forest. No three.js.

/** Glades are about this far apart, country with many of them or few this wide, and stands of one age and of one tone, in metres. */
const [gladeSize, openSize, ageSize, toneSize] = [420, 2600, 800, 560];
/** Where their noise starts among the terrain's offsets, after the rocks' and the undergrowth's. */
const [gladeSalt, openSalt, ageSalt, toneSalt] = [16, 44, 32, 36];

/** A forest at a place, were one there. */
export interface Stand {
    /** How closed it is, 0 in a glade to 1. */
    closed: number;
    /** How far from the edge of a glade, 0 to 1 some tens of metres in. */
    inside: number;
    /** 0 in a young stand to 1 in an old one. */
    age: number;
    /** What its leaves have in common, from 0 dark and cool to 1 light and warm. */
    tone: number;
}

// Above 0 in the forest, below in a glade.
function gladeField(terrain: Terrain, x: number, y: number, z: number, spacing: number): number
{
    const open = fieldAt(terrain, x, y, z, terrain.radius / openSize, openSalt, spacing);
    return fieldAt(terrain, x, y, z, terrain.radius / gladeSize, gladeSalt, spacing) + 0.46 - 0.4 * open;
}

function closedBy(field: number): number
{
    return smoothstep(0, 0.16, field);
}

/** How closed the woods are at a unit direction, 0 in a glade to 1. */
export function canopyAt(terrain: Terrain, at: readonly [number, number, number]): number
{
    return closedBy(gladeField(terrain, ...at, 0));
}

/** The stand at a unit direction; what is too fine for a spacing in metres is left out. */
export function standAt(terrain: Terrain, x: number, y: number, z: number, spacing: number): Stand
{
    const field = gladeField(terrain, x, y, z, spacing);
    const age = smoothstep(-0.3, 0.3, fieldAt(terrain, x, y, z, terrain.radius / ageSize, ageSalt, spacing));
    const own = fieldAt(terrain, x, y, z, terrain.radius / toneSize, toneSalt, spacing);
    // Young leaves are lighter.
    const tone = 0.15 + 0.2 * (1 - age) + 0.6 * smoothstep(-0.28, 0.28, own);
    return { closed: closedBy(field), inside: smoothstep(0, 0.34, field), age, tone };
}
