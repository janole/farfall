import type { Bob, GaitFeel } from "./gait.ts";
import { bobOffset, cadenceAt, runShare } from "./gait.ts";

// How the head rides on a walking body, on top of the step's travel from `gait.ts`. A walker's
// head is a mass on a spring and damper above the body: each footfall knocks it down and the
// stance lifts it again, and a drop off a stone overshoots and settles. While the head rises and
// falls and sways, it pitches and yaws to keep its gaze on a point a few metres ahead, as people
// do from about 1.2 m/s, so the distance stays calm while the near ground moves. On top come a
// small nod at heel strike, a roll towards the standing foot, a lean into turns, and the body's
// speed changing within each step: slowest over the standing leg, fastest falling into the next.
// Every part is scaled by its own `GaitFeel` value, zero is off. Pure, for the Node tests.
//
// Numbers from measured walking (Hirasaki et al. 1999; Imai et al. 2001; Cavagna 2020): head
// pitch under 7° peak to peak, roll a few degrees straight and more in turns, forward speed
// changing by some tenths of a metre per second within a step.

/** The head's numbers. Lengths in metres, times in seconds, angles in radians. */
export const headTable = {
    /** The gaze holds on a point this far ahead: near enough that the ground under it is still in view. */
    anchorDistance: 7,
    /** The head's spring: about four bounces a second, above a run's 2.2 steps so it barely swells their travel, damped to overshoot once and settle. */
    springFrequency: 4,
    springDamping: 0.5,
    /** Each footfall's knock to the head, as a downward speed: a few millimetres' dip at a walk, more at a run. */
    walkFootfall: 0.16,
    runFootfall: 0.22,
    /** Nod at heel strike, as half its swing: ±1.2°, under the measured 3–7° peak to peak, as the eyes calm the rest. */
    nod: 1.2 * Math.PI / 180,
    /** How far after the foot lands the nod is deepest, as a share of a step. */
    nodDelay: 0.08,
    /** Roll towards the standing foot: ±1°. */
    roll: Math.PI / 180,
    /** Lean into a turn as a share of the angle a cyclist would lean (atan of v·ω / g), up to a few degrees. */
    leanShare: 0.2,
    leanMax: 4 * Math.PI / 180,
    /** How quickly the lean follows a turn: a slow, well-damped settle, so mouse flicks don't jolt it. */
    leanFrequency: 1,
    leanDamping: 0.9,
    /** The body's speed swings by this share within a step, slowest over the standing leg. */
    surge: 0.07,
    /** A jump in the body's eye larger than this is a teleport (a reset or a view), not a step. */
    teleport: 0.5,
} as const;

const gravity = 9.81;
// Stepped in slices no longer than this, so the spring stays stable at any frame rate.
const maxSlice = 1 / 240;

/** The head's moving state between frames. */
export interface Head
{
    /** The head's height and vertical speed on its spring, in world metres. */
    y: number;
    v: number;
    /** Where the spring pulls it: the body's eye plus the step's travel; unset until the first step. */
    target: number | undefined;
    /** Footfalls counted, as the whole steps of the bob's phase. */
    steps: number;
    /** The lean into turns in radians, and how fast it changes. */
    lean: number;
    leanRate: number;
    /** The body's facing last step, for the turn rate. */
    yaw: number | undefined;
    /** The direction the body moves in, on the ground plane. */
    dirX: number;
    dirZ: number;
}

/** A head at rest, placed on the next step. */
export const stillHead: Head = { y: 0, v: 0, target: undefined, steps: 0, lean: 0, leanRate: 0, yaw: undefined, dirX: 0, dirZ: 0 };

/** What the body did this step. */
export interface Body
{
    /** The body's eye height in world metres, without any step motion. */
    eyeY: number;
    /** Its facing in radians, positive to the left. */
    yaw: number;
    /** The ground distance moved this step, in world x and z. */
    dx: number;
    dz: number;
}

/** The head's offsets from the body's eye and view. Up, right and forward in metres along the view; angles in radians. */
export interface HeadPose
{
    up: number;
    right: number;
    /** Along the direction the body moves on the ground, not where it looks. */
    forwardX: number;
    forwardZ: number;
    pitch: number;
    yaw: number;
    roll: number;
}

/** Moves the head along with the body over `seconds`, the bob already stepped. */
export function stepHead(head: Head, bob: Bob, body: Body, feel: GaitFeel, seconds: number): Head
{
    const target = body.eyeY + bobOffset(bob, feel.bob).up;
    const steps = Math.floor(bob.phase);
    if (head.target === undefined || Math.abs(target - head.target) > headTable.teleport)
    {
        return { ...stillHead, y: target, target, steps, yaw: body.yaw };
    }
    if (seconds <= 0) {return head;}

    const { springFrequency, springDamping, walkFootfall, runFootfall, leanShare, leanMax, leanFrequency, leanDamping } = headTable;
    let { y, v, lean, leanRate } = head;
    // A footfall knocks the head down; the spring lifts it back over the standing leg.
    if (steps > head.steps) {v -= (walkFootfall + (runFootfall - walkFootfall) * runShare(bob)) * bob.strength;}

    const turnRate = head.yaw === undefined ? 0 : wrap(body.yaw - head.yaw) / seconds;
    const wantedLean = Math.min(Math.max(Math.atan(bob.speed * turnRate / gravity) * leanShare, -leanMax), leanMax);
    const spring = 2 * Math.PI * springFrequency;
    const leaning = 2 * Math.PI * leanFrequency;
    const slices = Math.ceil(seconds / maxSlice);
    const slice = seconds / slices;
    const targetRate = (target - head.target) / seconds;
    for (let i = 1; i <= slices; i++)
    {
        // The spring damps against the body's own rise, so a steady climb carries the head without lag.
        const pull = head.target + (target - head.target) * i / slices;
        v -= (spring * spring * (y - pull) + 2 * springDamping * spring * (v - targetRate)) * slice;
        y += v * slice;
        leanRate -= (leaning * leaning * (lean - wantedLean) + 2 * leanDamping * leaning * leanRate) * slice;
        lean += leanRate * slice;
    }

    const moved = Math.hypot(body.dx, body.dz);
    const [dirX, dirZ] = moved > 1e-6 ? [body.dx / moved, body.dz / moved] : [head.dirX, head.dirZ];
    return { y, v, target, steps, lean, leanRate, yaw: body.yaw, dirX, dirZ };
}

/** The head's offsets for its state, the step's bob and the view's pitch. */
export function headPose(head: Head, bob: Bob, feel: GaitFeel, pitch: number): HeadPose
{
    const { anchorDistance, nod, nodDelay, roll, surge } = headTable;
    const travel = bobOffset(bob, feel.bob);
    const sprung = head.target === undefined ? 0 : (head.y - head.target) * feel.spring;
    const up = travel.up + sprung;
    const right = travel.right;
    // Turn the view to hold a point `anchorDistance` along it still: a rise looks down, a sway right looks left.
    const anchorPitch = -Math.atan(up * Math.cos(pitch) / anchorDistance) * feel.anchor;
    const anchorYaw = Math.atan(right / anchorDistance) * feel.anchor;
    const strength = bob.strength;
    const nodPitch = -nod * Math.cos(2 * Math.PI * (bob.phase - nodDelay)) * strength * feel.nod;
    // Positive roll tilts the view's top to the left: lean left into a left turn, and right over the right foot.
    const stepRoll = -roll * Math.sin(Math.PI * bob.phase) * strength;
    // The body is fastest just after a foot lands and slowest over the standing leg; its lead over its mean pace.
    const lead = surge * bob.speed * Math.sin(2 * Math.PI * bob.phase) / (2 * Math.PI * cadenceAt(bob.speed)) * strength * feel.surge;
    return {
        up,
        right,
        forwardX: head.dirX * lead,
        forwardZ: head.dirZ * lead,
        pitch: anchorPitch + nodPitch,
        yaw: anchorYaw,
        roll: (stepRoll + head.lean) * feel.roll,
    };
}

function wrap(angle: number): number
{
    return angle - Math.round(angle / (2 * Math.PI)) * 2 * Math.PI;
}
