import type { Planet } from "./system.ts";
import { surfaceDistance } from "./system.ts";
import type { WorldVec } from "./world.ts";

// Bank to turn: how left/right flies in air, in assisted mode. The stick asks for a bank angle and
// the bank turns the heading, as a plane's lift would; pulling up rolls deeper, so the pitch tightens
// the turn instead of climbing. It takes over from the flat yaw of space where the planet's own air
// is thick enough and the ship flies forward. Tuned by feel, not an aerodynamic model. Every value
// that shapes it is in `bankTuning`. In the plane steering style it goes on without air, at one turn
// rate whatever the speed, and in space, where there is no horizon, against a level the ship carries
// along (src/flight.ts). Nothing here touches three.js.

const degree = Math.PI / 180;

/** What shapes bank to turn; angles in radians, speeds in m/s, times in seconds. */
export const bankTuning = {
    /** The bank at full left/right, and with the stick pulled fully back as well. */
    bank: 60 * degree,
    pulledBank: 82 * degree,
    /** How quickly the ship rolls to the bank it is asked for, and how quickly it reaches that roll rate. */
    bankLag: 0.3,
    rollLag: 0.1,
    /** The roll's top rate and acceleration. */
    rollRate: 2.8,
    rollAcceleration: 16,
    /** The g in a real plane's level turn, g·tan(bank)/speed, in m/s²; more here, so turns are tighter. */
    pull: 24,
    /** The slowest and fastest turn a full bank gives, whatever the speed, in rad/s. */
    slowestTurn: 0.3,
    fastestTurn: 0.7,
    /** The turn a full bank gives without air, in rad/s: about the air's at 80 m/s. */
    spaceTurn: 0.5,
    /** How quickly the ship's own level swings to the planet's horizon where that is half faded, per second. */
    horizonPull: 1,
    /** How quickly a free roll takes the ship's own level along. */
    freeRollLag: 0.1,
    /** How quickly the turn follows the bank. */
    turnLag: 0.1,
    /** The air density, relative to the home planet's at its radius, below which the ship yaws flat and above which it fully banks. */
    thinAir: 0.02,
    thickAir: 0.15,
    /** The forward speeds between which flat yaw gives way to banking, so a hovering ship turns on the spot. */
    hoverSpeed: 10,
    flyingSpeed: 35,
    /** The cosines of the nose's angle to the horizon between which flat yaw gives way to banking: about 80° and 60°. */
    steepest: 0.17,
    steep: 0.5,
    /** How long the mouse's sideways deflection takes to spring back when banking, so a steady bank needs little movement. */
    mouseReturn: 0.45,
};

/** 0 below the first edge, 1 above the second, smooth between. */
export function smoothstep(from: number, to: number, value: number): number
{
    const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
    return t * t * (3 - 2 * t);
}

/** How much a planet's air carries the ship at a world position: 1 in thick air, 0 in thin air, above its top or with none. */
export function airShare(body: Planet, position: WorldVec): number
{
    const height = surfaceDistance(body, position);
    if (!body.atmosphere || height >= body.atmosphere.top) {return 0;}
    // In the density's logarithm, so the change spreads evenly over the height.
    const density = Math.log(body.air) - height / body.atmosphere.rayleighHeight;
    return smoothstep(Math.log(bankTuning.thinAir), Math.log(bankTuning.thickAir), density);
}

/** The bank the stick asks for, positive to the right. */
export function wantedBank(yaw: number, pitch: number): number
{
    return yaw * (bankTuning.bank + Math.max(pitch, 0) * (bankTuning.pulledBank - bankTuning.bank));
}

/** The heading's turn rate from a bank at a speed and a share of thick air, in rad/s, positive to the right; none with the wings level either way up. */
export function bankedTurn(bank: number, speed: number, air: number): number
{
    const natural = bankTuning.pull * Math.tan(bankTuning.bank) / Math.max(speed, 1);
    const inAir = Math.max(bankTuning.slowestTurn, Math.min(bankTuning.fastestTurn, natural));
    const full = bankTuning.spaceTurn + (inAir - bankTuning.spaceTurn) * air;
    // By the sine rather than the tangent: a shallow bank already turns, and past a full bank it adds no more.
    const share = Math.sin(bank) / Math.sin(bankTuning.bank);
    return full * Math.max(-1, Math.min(1, share));
}
