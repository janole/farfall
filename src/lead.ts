// Where to aim so a shot meets a moving target: the lead indicator's prediction. A shot leaves at a
// fixed speed relative to the shooter, so only the target's motion relative to the shooter counts;
// both move in straight lines until the shot arrives. No three.js, so it runs in Node.

/** A vector as plain numbers, in metres or metres per second. */
export interface Vec {
    x: number;
    y: number;
    z: number;
}

/** The cannon's muzzle speed relative to the ship, in m/s, until weapons bring their own. */
export const cannonSpeed = 1200;
/** Beyond this range the lead indicator is not shown: a shot would take too long to be worth aiming, in metres. */
export const gunRange = 3000;

/**
 * The time a shot at `speed` takes to meet a target at `offset` from the shooter moving at
 * `velocity` relative to it, or null when it can never catch up. Writes the meeting point,
 * relative to the shooter, to `out`.
 */
export function leadTime(offset: Vec, velocity: Vec, speed: number, out: Vec): number | null
{
    // |offset + velocity t| = speed t, a quadratic in t: a t² + b t + c = 0.
    const a = velocity.x ** 2 + velocity.y ** 2 + velocity.z ** 2 - speed ** 2;
    const b = 2 * (offset.x * velocity.x + offset.y * velocity.y + offset.z * velocity.z);
    const c = offset.x ** 2 + offset.y ** 2 + offset.z ** 2;
    let time: number;
    if (Math.abs(a) < 1e-9)
    {
        if (b >= 0) {return null;}
        time = -c / b;
    }
    else
    {
        const root = b * b - 4 * a * c;
        if (root < 0) {return null;}
        const sq = Math.sqrt(root);
        const [t1, t2] = [(-b - sq) / (2 * a), (-b + sq) / (2 * a)];
        const lowest = Math.min(t1, t2);
        time = lowest > 0 ? lowest : Math.max(t1, t2);
    }
    if (!(time > 0) || !Number.isFinite(time)) {return null;}
    out.x = offset.x + velocity.x * time;
    out.y = offset.y + velocity.y * time;
    out.z = offset.z + velocity.z * time;
    return time;
}
