import type { GaitFeel } from "./gait.ts";
import { standing, stepGait, targetVelocity } from "./gait.ts";

// First-person walking over any ground: a pose on the ground plane plus where it looks,
// stepped from the keys held through the gait (`gait.ts`). This is the `simple` walker: it glides
// over the given ground, and trunks are circles it slides around rather than stops at. `character.ts` is the `physics` one;
// both are a `Walker`, so the page swaps them with `?walker=`. Pure, so a Node test can walk off
// the road, into a tree and back.

/** Standing eye height above the ground. */
export const eyeHeight = 1.75;
const maxPitch = 1.45;
// Half a walker's shoulder width, kept clear of a trunk's surface.
const bodyRadius = 0.3;

/** What a walker needs to know about the ground: `y` points up, and positions are in metres. */
export interface Ground
{
    height: (x: number, z: number) => number;
    /** Whether a walker may be there, as on land and inside the world. */
    canStand: (x: number, z: number) => boolean;
}

/** A trunk the walker cannot pass through, as a circle on the ground plane. */
export interface Trunk
{
    x: number;
    z: number;
    radius: number;
    /** The tree's id in the change log. */
    id?: string;
}

/** Where the walker stands and looks. Yaw follows three.js: 0 looks down -z, positive turns left. */
export interface Pose
{
    x: number;
    z: number;
    yaw: number;
    pitch: number;
}

/** The movement asked for this frame: axes in [-1, 1], `turn` positive to the left. */
export interface WalkInput
{
    forward: number;
    strafe: number;
    turn: number;
    run: boolean;
}

/** A way of walking: where it stands and looks, moved by the input each frame. */
export interface Walker
{
    /** The pose at the eye's ground position. */
    pose: () => Pose;
    /** The eye position in metres. */
    eye: () => [number, number, number];
    /** Stands at a pose, at rest. */
    place: (pose: Pose) => void;
    /** Whether the feet are on walkable ground, rather than in the air or sliding down something too steep. */
    grounded: () => boolean;
    /** Turns by a look delta in radians, then walks by the input for `seconds`. */
    move: (look: { yaw: number; pitch: number }, input: WalkInput, seconds: number) => void;
}

/** The `simple` walker: the gait over the ground, sliding around the given trunks. */
export function simpleWalker(ground: Ground, start: Pose, trunks: readonly Trunk[], feel: GaitFeel): Walker
{
    let pose = start;
    let gait = standing;
    return {
        pose: () => pose,
        eye: () => eyePosition(ground, pose),
        place: next =>
        {
            pose = next;
            gait = standing;
        },
        grounded: () => true,
        move: (look, input, seconds) =>
        {
            const step = stepGait(gait, pose.yaw + look.yaw, input, seconds, feel);
            gait = step.gait;
            const turned = turnPose(pose, look.yaw + step.yaw, look.pitch);
            pose = slidePose(ground, turned, gait.vx * seconds, gait.vz * seconds, trunks);
        },
    };
}

/** Moves a pose by the input at full speed over `seconds`, sliding along trunks and the edge of where it can stand. */
export function stepPose(ground: Ground, pose: Pose, input: WalkInput, seconds: number, trunks: readonly Trunk[] = []): Pose
{
    const [vx, vz] = targetVelocity(pose.yaw, input);
    if (seconds <= 0) {return pose;}
    return slidePose(ground, pose, vx * seconds, vz * seconds, trunks);
}

/** Moves a pose by a ground offset, sliding along trunks and the edge of where it can stand. */
export function slidePose(ground: Ground, pose: Pose, dx: number, dz: number, trunks: readonly Trunk[] = []): Pose
{
    if (dx === 0 && dz === 0) {return pose;}
    for (const [mx, mz] of [[dx, dz], [dx, 0], [0, dz]] as const)
    {
        const [x, z] = clearTrunks(trunks, pose.x + mx, pose.z + mz);
        if (ground.canStand(x, z)) {return { ...pose, x, z };}
    }
    return pose;
}

/** Pushes a ground position out of any trunk it overlaps, so walking into one slides around it. */
export function clearTrunks(trunks: readonly Trunk[], x: number, z: number): [number, number]
{
    for (const trunk of trunks)
    {
        const reach = trunk.radius + bodyRadius;
        const dx = x - trunk.x;
        const dz = z - trunk.z;
        const d2 = dx * dx + dz * dz;
        if (d2 >= reach * reach) {continue;}
        const d = Math.sqrt(d2);
        // Dead centre has no direction to push in; step out along +x.
        const [ux, uz] = d > 1e-6 ? [dx / d, dz / d] : [1, 0];
        x = trunk.x + ux * reach;
        z = trunk.z + uz * reach;
    }
    return [x, z];
}

/** Turns a pose by a look delta in radians, keeping the pitch short of straight up or down. */
export function turnPose(pose: Pose, yaw: number, pitch: number): Pose
{
    return { ...pose, yaw: wrapAngle(pose.yaw + yaw), pitch: Math.min(Math.max(pose.pitch + pitch, -maxPitch), maxPitch) };
}

/** The eye position for a pose, following the ground. */
export function eyePosition(ground: Pick<Ground, "height">, pose: Pose): [number, number, number]
{
    return [pose.x, ground.height(pose.x, pose.z) + eyeHeight, pose.z];
}

/** Wraps an angle into (-π, π]. */
export function wrapAngle(angle: number): number
{
    const turns = Math.round(angle / (2 * Math.PI));
    return angle - turns * 2 * Math.PI;
}
