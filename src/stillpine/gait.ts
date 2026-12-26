import type { WalkInput } from "./walker.ts";

// How a walker's body moves, apart from what it collides with: speeds that differ forwards,
// sideways and backwards, a body that takes time to get going, stop and turn, and the eye's small
// rise and fall with each step. Both walkers use it, so it can be compared on either. Every number
// lives in `gaitTable` with its reason. Pure, for the Node tests.

/** The gait's numbers. Speeds in metres per second, times in seconds, angles in radians. */
export const gaitTable = {
    /** An unhurried walk on a forest road. */
    walkSpeed: 1.4,
    /** A jog; only forwards: nobody runs sideways or backwards on rough ground. */
    runSpeed: 3.5,
    /** Sidesteps are shorter and slower than forward steps: about three quarters. */
    sideSpeed: 1.05,
    /** Stepping backwards, unable to see where the foot lands: about two thirds. */
    backSpeed: 0.9,
    /** From standing to a walk: a body leans in for a step or two before it has its pace. */
    startTime: 0.28,
    /** From a walk to standing: quicker than starting, one braking step. */
    stopTime: 0.18,
    /** From a walk up to a run: the longer ramp of lengthening strides. */
    runUpTime: 0.65,
    /** From a run to a walk: a run takes a few strides to bleed off. */
    runDownTime: 0.35,
    /** Turning on the arrow keys: a quarter turn per second, a comfortable look round. */
    turnRate: Math.PI / 2,
    /** Getting a turn going: the shoulders and feet follow the head. */
    turnUpTime: 0.18,
    /** Ending a turn: the eye settles faster than it started. */
    turnDownTime: 0.08,
    /**
     * Steps per second at a walk and a run; slower walking takes slower steps. An unhurried walker
     * takes long, easy strides (0.93 m at a walk, 1.6 m at a run): at 1.8 steps a second walking,
     * or 2.5 running, the eye seemed to step busily without covering ground.
     */
    walkCadence: 1.5,
    runCadence: 2.2,
    /**
     * The eye's rise and fall per step at a walk and a run, in metres, half of each step's travel.
     * Measured heads travel about 4 cm peak to peak at an unhurried walk and more with speed
     * (Hirasaki et al. 1999); with the gaze held on a point ahead (`head.ts`) that reads as calm.
     * A run's legs soak up part of its strides. Between a walk and a run it grows smoothly with speed.
     */
    walkBob: 0.02,
    runBob: 0.022,
    /** Side-to-side sway, once per pair of steps, at a walk and a run, in metres: about 3.6 cm peak to peak walking, a little under the measured 5 cm. */
    walkSway: 0.018,
    runSway: 0.014,
    /**
     * How softly each footfall rounds the bottom of a walking step's arc: zero is a sharp landing.
     * Towards a run the step's shape blends into a plain sine, as the legs spring rather than vault.
     */
    landing: 0.25,
    /** How fast the bob fades in and out as walking starts, stops or is blocked. */
    bobFade: 0.15,
} as const;

/**
 * Which parts of the gait are on: momentum ramps speeds and turns, and each number scales one part
 * of the head's motion, zero being off: `bob` the step's travel, and the rest the head's (`head.ts`).
 */
export interface GaitFeel
{
    footsteps: boolean;
    ambience: boolean;
    momentum: boolean;
    bob: number;
    /** Whether the eye glides over a sudden step up or down instead of jumping with the feet. */
    ease: boolean;
    /** Holding the gaze on a point ahead against the travel. */
    anchor: number;
    /** The nod at each heel strike. */
    nod: number;
    /** The roll towards the standing foot and the lean into turns. */
    roll: number;
    /** The head's spring over footfalls and landings. */
    spring: number;
    /** The change of speed within each step. */
    surge: number;
}

/** Independent switches in the menu and the address. */
export const feelSwitches = ["momentum", "ease", "footsteps", "ambience"] as const;

/** The feel names that are scales, in the order the address and the menu list them. */
export const feelScales = ["bob", "anchor", "nod", "roll", "spring", "surge"] as const;
export type FeelScale = typeof feelScales[number];

/**
 * Everything on. The nod, the roll and lean, and the spring are toned down from their full
 * strength in `head.ts`, as picked on a walk test: the full values read as busy.
 */
export function defaultFeel(): GaitFeel
{
    return { footsteps: true, ambience: true, momentum: true, bob: 1, ease: true, anchor: 1, nod: 0.7, roll: 0.5, spring: 0.5, surge: 1 };
}

/** A walker's moving state: its ground velocity in world x and z and how fast it turns. */
export interface Gait
{
    vx: number;
    vz: number;
    /** Yaw rate in radians per second, positive turning left. */
    turning: number;
}

/** A body at rest. */
export const standing: Gait = { vx: 0, vz: 0, turning: 0 };

/** The ground velocity the input asks for when facing along `yaw`, before any ramp. */
export function targetVelocity(yaw: number, input: WalkInput): [number, number]
{
    const { walkSpeed, runSpeed, sideSpeed, backSpeed } = gaitTable;
    const length = Math.hypot(input.forward, input.strafe);
    if (length === 0) {return [0, 0];}
    // The direction of the keys, scaled per axis, so a diagonal blends the two speeds.
    const ahead = input.forward >= 0 ? (input.run ? runSpeed : walkSpeed) : backSpeed;
    const forward = input.forward / length * ahead;
    const strafe = input.strafe / length * sideSpeed;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    // Forward is (-sin, -cos) and right is (cos, -sin) in x and z.
    return [-sin * forward + cos * strafe, -cos * forward - sin * strafe];
}

/** Moves the gait towards what the input asks for over `seconds`; returns the new gait and the yaw turned. */
export function stepGait(gait: Gait, yaw: number, input: WalkInput, seconds: number, feel: GaitFeel): { gait: Gait; yaw: number }
{
    const { walkSpeed, runSpeed, startTime, stopTime, runUpTime, runDownTime, turnRate, turnUpTime, turnDownTime } = gaitTable;
    const wanted = input.turn * turnRate;
    let turning = wanted;
    if (feel.momentum)
    {
        const speeding = Math.abs(wanted) > Math.abs(gait.turning) && wanted * gait.turning >= 0;
        turning = approach(gait.turning, wanted, (speeding ? turnRate / turnUpTime : turnRate / turnDownTime) * seconds);
    }
    // Average the old and new turn rates, so a ramp turns the same however it is sliced.
    const turned = (feel.momentum ? (gait.turning + turning) / 2 : turning) * seconds;
    const [tx, tz] = targetVelocity(yaw + turned, input);
    if (!feel.momentum) {return { gait: { vx: tx, vz: tz, turning }, yaw: turned };}

    const speed = Math.hypot(gait.vx, gait.vz);
    const target = Math.hypot(tx, tz);
    const along = gait.vx * tx + gait.vz * tz;
    // Speeding up in roughly the same direction uses the start or run-up ramp; anything else, such as
    // stopping, slowing or reversing, brakes, so a reversal passes through standing.
    const rate = target > speed && along >= 0
        ? (speed < walkSpeed ? walkSpeed / startTime : (runSpeed - walkSpeed) / runUpTime)
        : (speed > walkSpeed ? runSpeed / runDownTime : walkSpeed / stopTime);
    const dx = tx - gait.vx;
    const dz = tz - gait.vz;
    const gap = Math.hypot(dx, dz);
    const reach = Math.min(1, rate * seconds / Math.max(gap, 1e-12));
    return { gait: { vx: gait.vx + dx * reach, vz: gait.vz + dz * reach, turning }, yaw: turned };
}

/** The eye's step motion: where it is in the stride and how strongly it moves. */
export interface Bob
{
    /** Steps taken, as a running count; the fraction is where in the step the eye is. */
    phase: number;
    /** From zero (still) to one (in full stride), faded so starts and stops ease. */
    strength: number;
    /** The speed the current bob is sized for, smoothed with the strength. */
    speed: number;
}

const stillStrength = 1e-3;

/** A still eye. */
export const stillBob: Bob = { phase: 0, strength: 0, speed: 0 };

/** Advances the bob by the ground distance the body actually moved, which is nothing against a wall or in the air. */
export function stepBob(bob: Bob, moved: number, grounded: boolean, seconds: number): Bob
{
    if (seconds <= 0) {return bob;}
    const { walkSpeed, bobFade } = gaitTable;
    const speed = grounded ? moved / seconds : 0;
    const fade = Math.min(1, seconds / bobFade);
    // Below a walk a step is shorter rather than slower, until a shuffle.
    const pace = Math.min(speed / walkSpeed, 1);
    const faded = bob.strength + (pace - bob.strength) * fade;
    // A fade never quite ends; below a hundredth of a millimetre, call it still.
    const strength = faded < stillStrength ? 0 : faded;
    const smoothed = bob.speed + (speed - bob.speed) * fade;
    const cadence = cadenceAt(smoothed);
    const steps = speed > 0 ? cadence * seconds * Math.sqrt(pace) : 0;
    return { phase: bob.phase + steps, strength, speed: smoothed };
}

/** The eye's offset for a bob: metres up, and metres to the walker's right. */
export function bobOffset(bob: Bob, scale: number): { up: number; right: number }
{
    const { walkBob, runBob, walkSway, runSway } = gaitTable;
    if (scale === 0 || bob.strength === 0) {return { up: 0, right: 0 };}
    const running = runShare(bob);
    const height = walkBob + (runBob - walkBob) * running;
    const sway = walkSway + (runSway - walkSway) * running;
    // Walking, the head vaults over the standing leg in an arc and dips as each foot lands; running,
    // it rises and falls evenly. The sway follows the standing foot.
    const walking = 2 * (stepArc(bob.phase) - arcMean);
    const springing = -Math.cos(2 * Math.PI * bob.phase);
    const up = (walking + (springing - walking) * running) * height * bob.strength * scale;
    const right = Math.sin(Math.PI * bob.phase) * sway * bob.strength * scale;
    return { up, right };
}

/** Steps per second at a ground speed, from a walk's cadence up to a run's. */
export function cadenceAt(speed: number): number
{
    const { walkSpeed, runSpeed, walkCadence, runCadence } = gaitTable;
    return walkCadence + (runCadence - walkCadence) * clamp01((speed - walkSpeed) / (runSpeed - walkSpeed));
}

/** How far a bob is from a walk (zero) to a run (one), eased at both ends. */
export function runShare(bob: Bob): number
{
    const { walkSpeed, runSpeed } = gaitTable;
    const u = clamp01((bob.speed - walkSpeed) / (runSpeed - walkSpeed));
    return u * u * (3 - 2 * u);
}

/** The head's height through a step from zero (a foot landing) to one (over the standing leg), softened at the landing. */
function stepArc(phase: number): number
{
    const { landing } = gaitTable;
    const rise = Math.hypot(Math.sin(Math.PI * phase), landing);
    return (rise - landing) / (Math.hypot(1, landing) - landing);
}

// The arc's average over a step, so walking neither raises nor lowers the eye on average.
const arcMean = Array.from({ length: 256 }, (_, i) => stepArc((i + 0.5) / 256)).reduce((sum, value) => sum + value, 0) / 256;

function approach(from: number, to: number, by: number): number
{
    return from < to ? Math.min(from + by, to) : Math.max(from - by, to);
}

function clamp01(value: number): number
{
    return Math.min(Math.max(value, 0), 1);
}
