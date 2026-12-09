// How fast the ship may go: one limit that grows with the height above the reference body's ground,
// so the same controls creep along the ground and cross millions of kilometres between planets. Near
// the ground it starts slow enough to steer through valleys and grows by 10% of the height per
// second; from a few tens of kilometres up the growth steepens towards 30%, so the climb out and
// the fall in each take under a minute and the whole trip to the next planet about two. Since the limit shrinks with the height above the body
// ahead, assisted flight slows down on arrival by itself. Nothing here touches three.js.

/** The speed limit at the ground, in m/s. */
const groundSpeed = 70;
/** The limit's growth per second as a share of the height: near the ground and far out. */
const lowGrowth = 0.1;
const highGrowth = 0.3;
/** The height at which the growth is halfway between the two, in metres. */
const growthHeight = 30_000;

/** The limit's growth per second as a share of the height above the ground. */
function growth(height: number): number
{
    return lowGrowth + (highGrowth - lowGrowth) * height / (height + growthHeight);
}

/** The top speed at a height above the ground: 70 m/s at the ground, 75 m/s at 50 m, about 180 m/s at 1 km, 1.6 km/s at 10 km and 600 km/s at 2,000 km. */
export function speedLimit(height: number): number
{
    const h = Math.max(height, 0);
    return groundSpeed + h * growth(h);
}

/** The ship's thrust as an acceleration at a height: enough to reach the speed limit in about two seconds, and to slow down with it when falling in. */
export function thrustAcceleration(height: number): number
{
    const h = Math.max(height, 0);
    return Math.max(40, Math.max(0.5, 3 * growth(h)) * speedLimit(h));
}

/** The time to climb or fall between two heights at the speed limit, in seconds. */
function climbTime(from: number, to: number): number
{
    const low = Math.max(Math.min(from, to), 1);
    const high = Math.max(from, to, 1);
    // Midpoint rule in log height: the limit grows roughly in proportion to the height.
    const steps = 48;
    const ratio = Math.log(high / low) / steps;
    let time = 0;
    for (let i = 0; i < steps; i++)
    {
        const h = low * Math.exp((i + 0.5) * ratio);
        time += h * ratio / speedLimit(h);
    }
    return time;
}

/**
 * The time to fly straight to a target at the speed limit, in seconds, arriving at a height above its
 * ground: climbing from the height above the body the ship leaves (Infinity when it is already falling
 * towards the target) and falling in over the distance to the target's ground.
 */
export function cruiseTime(heightAboveLeaving: number, distanceToTarget: number, arrival: number): number
{
    const way = Math.max(distanceToTarget - arrival, 0);
    if (way === 0) {return 0;}
    // The two heights meet where they are equal, unless the ship is past that point already.
    const crossing = (distanceToTarget - heightAboveLeaving) / 2;
    if (crossing <= 0) {return climbTime(distanceToTarget, arrival);}
    const meet = heightAboveLeaving + crossing;
    return climbTime(heightAboveLeaving, meet) + climbTime(arrival, meet);
}
