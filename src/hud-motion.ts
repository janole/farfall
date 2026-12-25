import type { Quaternion } from "three/webgpu";
import { Vector3 } from "three/webgpu";

// The instruments' small movements: they sweep in once at the start, and lag a little behind the
// ship as if loosely mounted, against its acceleration and its turns along its own axes. The
// marks in the world never move with it. Adapted from Stillpine's src/hud-motion.ts (7853cb1) by the
// same author, for a ship that turns every way. It doesn't touch the page, so it runs in Node.

/** The ship as the motion sees it: velocity in m/s, orientation, and turn rates in rad/s round its right, top and tail. */
export interface Moving
{
    velocity: Vector3;
    orientation: Quaternion;
    spin: Vector3;
}

/** How far the instruments are out of place, in HUD units, right and down. */
export interface Sway
{
    x: number;
    y: number;
}

/** The furthest they go: sideways, up and down. */
const reach = { side: 13, up: 9, down: 13 };
/** The acceleration in m/s² that takes them halfway there. The cruise drive's are thousands of times the combat drive's, so there is no straight scale. */
const halfway = 40;
/** What a turn of one rad/s counts as, in the same shares of the reach. */
const turnShare = { yaw: 0.45, pitch: 0.35, roll: 0.12 };
/** How quickly the felt push and the sway follow, per second. */
const follow = { felt: 5, sway: 7.5 };
/** Longer than this between two frames is a jump or a pause, not a push, in seconds. */
const longest = 0.25;
const sweepTime = 1100;
/** The most a single frame adds to the sweep, in milliseconds, so that a slow first one doesn't swallow it. */
const sweepStep = 50;

const ease = (rate: number, seconds: number): number => 1 - Math.exp(-rate * seconds);
const softly = (v: number): number => v / (Math.abs(v) + halfway);
const share = (v: number): number => Math.max(-1, Math.min(1, v));

const towards = (from: Sway, to: Sway, part: number): Sway => ({ x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part });

/** The sweep and the sway of one HUD, stepped once per frame. */
export function createHudMotion()
{
    const push = new Vector3();
    const last = new Vector3();
    let felt: Sway = { x: 0, y: 0 };
    let sway: Sway = { x: 0, y: 0 };
    let lastTime: number | undefined;
    let lastNow: number | undefined;
    let swept = 0;
    return {
        /** Advances to the scene's time in seconds and the page's in milliseconds. With `still`, everything rests in its place. */
        step: ({ velocity, orientation, spin }: Moving, time: number, now: number, still: boolean): void =>
        {
            swept = Math.min(sweepTime, swept + Math.min(sweepStep, Math.max(0, now - (lastNow ?? now))));
            lastNow = now;
            const passed = lastTime === undefined ? 0 : time - lastTime;
            if (passed > 0 && passed < longest)
            {
                push.subVectors(velocity, last).divideScalar(passed).applyQuaternion(orientation.clone().invert());
                const wanted = {
                    x: share(-softly(push.x) + spin.y * turnShare.yaw + spin.z * turnShare.roll),
                    // Up on the canvas is negative: a push ahead lifts them, one upwards or a nose going up leaves them below.
                    y: share(softly(push.y) + softly(push.z) + spin.x * turnShare.pitch),
                };
                felt = towards(felt, wanted, ease(follow.felt, passed));
                sway = towards(sway, felt, ease(follow.sway, passed));
            }
            if (still) {felt = sway = { x: 0, y: 0 };}
            last.copy(velocity);
            lastTime = time;
        },
        sway: (): Sway => ({ x: sway.x * reach.side, y: sway.y * (sway.y < 0 ? reach.up : reach.down) }),
        /** From 0 at the start to 1 once the instruments are in. */
        sweep: (): number => swept / sweepTime,
    };
}
