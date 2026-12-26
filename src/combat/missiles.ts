import { Vector3 } from "three/webgpu";

// Missiles and what fools them. A seeker needs a target ahead for a moment before a missile leaves;
// the missile then flies itself, matching its target's motion and closing in at its own speed, and
// gives up once the target is out of the cone it sees. Flares draw it off: the nearest one it can see
// takes the target's place, unless it is already too close to be fooled. No drawing, so it runs in
// Node.

/** Every number of the missiles in one place, in metres, seconds and radians. */
export const missileTuning = {
    points: 70,
    range: 4500,
    /** How far off the nose the seeker still sees, and how long it takes to lock. */
    seekerCone: 0.35,
    seekerTime: 1.2,
    /** How fast a missile closes in on its target, and how hard it can push. */
    speed: 600,
    push: 220,
    /** How quickly it corrects its course, in seconds. */
    lag: 0.25,
    /** How fast it is pushed out ahead of the ship. */
    launch: 60,
    life: 14,
    /** How near counts as a hit: its warhead's reach. */
    radius: 6,
    /** How far off its nose a missile sees, and how long after launch it starts to mind. */
    cone: 1.05,
    blind: 1,
    carried: 6,
    reload: 8,
};

/** Every number of the flares. */
export const flareTuning = {
    /** Charges carried, how long one takes to come back, and flares per charge. */
    carried: 4,
    reload: 10,
    burst: 3,
    life: 3.5,
    /** How fast they are thrown out, in m/s. */
    speed: 45,
    /** A missile this near is no longer fooled, one beyond the far limit not yet. */
    near: 150,
    far: 2000,
    /** A missile goes off this near to the flare it follows. */
    radius: 12,
};

/** A missile's flight, in world terms. */
export interface Missile {
    owner: number;
    target: number;
    position: Vector3;
    velocity: Vector3;
    /** The way its nose points. */
    nose: Vector3;
    age: number;
    /** The flare it follows instead of its target. */
    lure: Flare | null;
    /** Whether it has lost its target and flies on blindly. */
    lost: boolean;
}

/** A burning flare. */
export interface Flare {
    owner: number;
    position: Vector3;
    velocity: Vector3;
    age: number;
}

/** What a missile flies at. */
interface Mark {
    position: Vector3;
    velocity: Vector3;
}

const offset = new Vector3();
const wanted = new Vector3();

/** Whether a missile sees a point: within its cone. */
function sees(missile: Missile, position: Vector3): boolean
{
    return missile.nose.angleTo(offset.subVectors(position, missile.position)) < missileTuning.cone;
}

/** Whether a flare fools a missile that is after whoever dropped it. */
export function fooled(missile: Missile, flare: Flare, target: Mark): boolean
{
    if (missile.lure || missile.lost || missile.target !== flare.owner) {return false;}
    const distance = missile.position.distanceTo(target.position);
    return distance > flareTuning.near && distance < flareTuning.far && sees(missile, flare.position);
}

/** Steers a missile at its mark for a step and moves it on; with no mark, or one out of sight, it flies straight. */
export function flyMissile(missile: Missile, mark: Mark | null, dt: number): void
{
    missile.age += dt;
    if (missile.age > missileTuning.blind && !missile.lost && (!mark || !sees(missile, mark.position))) {missile.lost = true;}
    if (mark && !missile.lost)
    {
        // The change that turns its motion relative to the mark into one straight at it.
        wanted.subVectors(mark.position, missile.position).setLength(missileTuning.speed);
        wanted.add(mark.velocity).sub(missile.velocity).divideScalar(missileTuning.lag).clampLength(0, missileTuning.push);
        missile.velocity.addScaledVector(wanted, dt);
        offset.subVectors(mark.position, missile.position).normalize();
        missile.nose.lerp(offset, Math.min(1, dt * 5)).normalize();
    }
    missile.position.addScaledVector(missile.velocity, dt);
}

/** A launcher's or dispenser's charges, which come back one after another. */
export interface Rack {
    left: number;
    /** Seconds until the next charge is back. */
    wait: number;
}

/** A full rack. */
export function fullRack({ carried, reload }: { carried: number; reload: number }): Rack
{
    return { left: carried, wait: reload };
}

/** Lets a charge come back when it is time. */
export function reloadRack(rack: Rack, { carried, reload }: { carried: number; reload: number }, dt: number): void
{
    if (rack.left >= carried) {return;}
    rack.wait -= dt;
    if (rack.wait > 0) {return;}
    rack.left++;
    rack.wait += reload;
}

/** One step of the seeker's lock on something at an offset from the ship: its share from 0 to 1, which falls off quickly out of sight. */
export function seek(share: number, nose: Vector3, target: Vector3 | null, dt: number): number
{
    const seen = target !== null && target.length() < missileTuning.range && nose.angleTo(target) < missileTuning.seekerCone;
    return Math.max(0, Math.min(1, share + (seen ? dt : -2 * dt) / missileTuning.seekerTime));
}
