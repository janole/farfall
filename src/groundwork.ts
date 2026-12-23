// What people have dug and filled: earthworks that pull the ground towards a height of their own,
// such as a settlement's graded land or a road's bed. This is the seam between the terrain and
// whoever levels it. src/terrain.ts asks a planet's groundwork which works reach a patch or a
// point and applies them in order, after the noise and before the lakes, to the height, to the
// slope the vertices are lit by and to the share of the natural ground that is left, which tells
// the ground shader (src/relief.ts) how much of its own finer relief to add. So vertex and pixel
// level the same ground. Without works the ground is exactly the noise's. No three.js.

/** What an earthwork does at a point. */
export interface Hold {
    /** How far it pulls the ground to its height, 0 to 1. */
    share: number;
    /** The height it wants, in metres above the planet's radius. */
    height: number;
    /** How the share changes along the ground, per metre. */
    shareSlope: [number, number, number];
    /** The wanted height's slope, in metres per metre. */
    heightSlope: [number, number, number];
}

/** One piece of levelled ground. */
export interface Earthwork {
    /** The size of what it levels, in metres: vertices half of it apart don't show it, a quarter apart they show it whole. */
    span: number;
    /**
     * Writes what it does at a unit direction into `out`; false where it does nothing. The share
     * has to fade to 0 smoothly before that, or the ground would step.
     */
    at: (x: number, y: number, z: number, out: Hold) => boolean;
}

/** A square of a cube face: a quadtree patch, or for a single point the deepest one it lies in. */
export interface GroundSquare {
    face: number;
    level: number;
    x: number;
    y: number;
}

/** A planet's earthworks. */
export interface Groundwork {
    /**
     * Every work that reaches into a square, except those that vertices this far apart don't show.
     * Always in the same order, so that squares that share an edge agree along it.
     */
    worksIn: (square: GroundSquare, spacing: number) => readonly Earthwork[];
}

/** How much of a work vertices this far apart show, 0 to 1. */
export function shownBy(span: number, spacing: number): number
{
    return Math.min(1, Math.max(0, span / spacing / 2 - 1));
}

// The holds at the point last asked for, reused from point to point.
const holds: Hold[] = [];
let held = 0;

/** Notes what the works do at a unit direction, for `levelled` and `levelSlopes`; returns whether they do anything. */
export function holdGround(works: readonly Earthwork[], x: number, y: number, z: number, spacing: number): boolean
{
    held = 0;
    for (const work of works)
    {
        const shown = shownBy(work.span, spacing);
        if (shown <= 0) {continue;}
        const hold = holds[held] ??= { share: 0, height: 0, shareSlope: [0, 0, 0], heightSlope: [0, 0, 0] };
        if (!work.at(x, y, z, hold)) {continue;}
        hold.share *= shown;
        for (let c = 0; c < 3; c++) {hold.shareSlope[c] = (hold.shareSlope[c] ?? 0) * shown;}
        held++;
    }
    return held > 0;
}

/** The ground's height at the noted point once it is levelled. */
export function levelled(height: number): number
{
    for (let n = 0; n < held; n++)
    {
        const { share, height: wanted } = holds[n] as Hold;
        height += share * (wanted - height);
    }
    return height;
}

/** The share of the natural ground the works leave at the noted point. */
export function naturalShare(): number
{
    let left = 1;
    for (let n = 0; n < held; n++) {left *= 1 - (holds[n] as Hold).share;}
    return left;
}

/** Levels the slopes at the noted point: the ground's own and the part from its finest octaves, given its natural height. Returns the share of the natural ground that is left. */
export function levelSlopes(height: number, slope: number[], fine: number[]): number
{
    let left = 1;
    for (let n = 0; n < held; n++)
    {
        const { share, height: wanted, shareSlope, heightSlope } = holds[n] as Hold;
        const keep = 1 - share;
        for (let c = 0; c < 3; c++)
        {
            slope[c] = keep * (slope[c] ?? 0) + share * (heightSlope[c] ?? 0) + (wanted - height) * (shareSlope[c] ?? 0);
            fine[c] = keep * (fine[c] ?? 0);
        }
        height += share * (wanted - height);
        left *= keep;
    }
    return left;
}
