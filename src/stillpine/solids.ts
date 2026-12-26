// The shapes of what a physics world collides with besides the ground, in metres and in the same
// transforms as their meshes: trunks as tapered capsules, stones as scaled, rotated icosahedra,
// stumps as cylinders and broken wood as hulls. Where they stand is up to the game. Pure.

/** A trunk standing on the ground: a capsule tapering from the root flare towards the crown. */
export interface TrunkSolid
{
    kind: "trunk";
    /** Names it for `solid`, `refresh` and whoever keeps track of changes. */
    id?: string;
    x: number;
    /** Ground height at the trunk's centre. */
    y: number;
    z: number;
    bottomRadius: number;
    topRadius: number;
    /** Height of the tapered part above the ground. */
    length: number;
}

/** A stone: the unit icosahedron scaled per axis, then turned by a YXZ Euler rotation, as three.js does. */
export interface StoneSolid
{
    kind: "stone";
    id?: string;
    x: number;
    y: number;
    z: number;
    scale: readonly [number, number, number];
    rotation: readonly [number, number, number];
}

/** What a cut leaves of a trunk: an upright cylinder on the ground. */
export interface StumpSolid
{
    kind: "stump";
    id?: string;
    x: number;
    y: number;
    z: number;
    radius: number;
    length: number;
}

/** Broken wood a foot steps over and a wheel rolls over: a low hull through points in world metres. */
export interface DebrisSolid
{
    kind: "debris";
    id?: string;
    x: number;
    z: number;
    points: readonly (readonly [number, number, number])[];
}

/** A piece of a felled trunk, tapering between two points in world metres. */
export interface LogSolid
{
    kind: "log";
    id?: string;
    x: number;
    z: number;
    from: readonly [number, number, number];
    to: readonly [number, number, number];
    radii: readonly [number, number];
}

/** Anything static the physics world collides with besides the ground. */
export type Solid = TrunkSolid | StoneSolid | StumpSolid | DebrisSolid | LogSolid;

const golden = (1 + Math.sqrt(5)) / 2;
const icosahedron = [
    [-1, golden, 0], [1, golden, 0], [-1, -golden, 0], [1, -golden, 0],
    [0, -1, golden], [0, 1, golden], [0, -1, -golden], [0, 1, -golden],
    [golden, 0, -1], [golden, 0, 1], [-golden, 0, -1], [-golden, 0, 1],
].map(([x = 0, y = 0, z = 0]) =>
{
    const length = Math.hypot(x, y, z);
    return [x / length, y / length, z / length] as const;
});

/** A stone's hull points around its centre, scaled but not yet rotated: the vertices three.js's unit icosahedron has. */
export function stoneHull(stone: StoneSolid): [number, number, number][]
{
    const [sx, sy, sz] = stone.scale;
    return icosahedron.map(([x, y, z]) => [x * sx, y * sy, z * sz]);
}

/** A YXZ Euler rotation as a quaternion [x, y, z, w], matching three.js's `Quaternion.setFromEuler`. */
export function eulerQuaternion([x, y, z]: readonly [number, number, number]): [number, number, number, number]
{
    const c1 = Math.cos(x / 2);
    const c2 = Math.cos(y / 2);
    const c3 = Math.cos(z / 2);
    const s1 = Math.sin(x / 2);
    const s2 = Math.sin(y / 2);
    const s3 = Math.sin(z / 2);
    return [
        s1 * c2 * c3 + c1 * s2 * s3,
        c1 * s2 * c3 - s1 * c2 * s3,
        c1 * c2 * s3 - s1 * s2 * c3,
        c1 * c2 * c3 + s1 * s2 * s3,
    ];
}
