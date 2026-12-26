import type { Gait, GaitFeel } from "./gait.ts";
import { standing, stepGait } from "./gait.ts";
import type { Physics } from "./physics.ts";
import { layerMoving } from "./physics.ts";
import type { Ground, Pose, Walker } from "./walker.ts";
import { eyeHeight, turnPose } from "./walker.ts";

// The `physics` walker: a Jolt virtual character (CharacterVirtual, from Jolt Physics, MIT) in the
// physics world. A capsule the height and width of a walker meets the height field, trunks and
// stones as they are: it climbs ground up to the steepness limit and slides back down anything
// steeper, steps up onto stones and roots, and slides along trunks and rocks too tall to step on.
// It moves at the world's fixed 60 Hz on its own clock, so it walks while the scene is paused, and
// the eye is blended between its last two steps. Its speed and turns come from the gait; over a
// sudden step up or down, the eye glides after the feet rather than jumping. Where it may stand at all, as on land, comes
// from the game's `Ground`, as for the `simple` walker, and its gravity is the world's. Standing still on walkable ground it does not
// update at all, so a pose it was placed at holds exactly.

/** The capsule and how it meets the ground; each number with its reason. */
export const characterShape = {
    /** Standing height: the eye sits 5 cm below the crown. */
    height: 1.8,
    /** Half the shoulder width, as the `simple` walker keeps clear of trunks. */
    radius: 0.3,
    /** Steepest ground it walks up: 40° is a scramble on loose forest soil; the bank above the bend is steeper. */
    maxSlope: 40 * Math.PI / 180,
    /** Tallest stone or root it steps onto without a jump. */
    stepUp: 0.25,
    /** How far it follows ground falling away under it, rather than leaving it, when walking downhill. */
    stickDown: 0.3,
    /** Gap Jolt keeps to every surface while solving contacts. */
    padding: 0.02,
    /**
     * Walking almost straight into a trunk, Jolt stops the character dead; a walker would step
     * round. Within this angle of head-on (about 15 cm off a trunk's centre), it is turned along the
     * trunk at this share of its speed instead, to the side it was already off-centre.
     */
    slideAngle: 25 * Math.PI / 180,
    slideShare: 0.6,
    /**
     * The capsule's round foot already rides up a stone over a few frames; what rises faster than
     * the steepest walkable slope the eye takes up over this time constant instead, about a fifth of a stride.
     */
    easeTime: 0.1,
} as const;

const stepSeconds = 1 / 60;
// A long stall must not turn into a burst of catch-up steps, as in the world's own clock.
const maxStepsPerMove = 6;
const tolerance = 1e-9;
// Placed this far above the ground, it settles onto the height field within a few steps.
const placeLift = 0.1;
const settleDepth = 0.5;
// A contact whose normal rises less than this is a wall, such as a trunk's side.
const wallRise = 0.3;
// Below this the eye has caught up with the feet.
const easeDone = 1e-4;

/** A walk in mid-step, in its world's coordinates, so that it can go on in another world without a jolt. */
export interface Stride
{
    /** Where the feet are after the last fixed step. */
    feet: readonly [number, number, number];
    /** The feet before that step, with the eye's lag in the height. */
    before: readonly [number, number, number];
    /** How far the eye still lags behind the feet, in metres. */
    lag: number;
    /** Seconds walked since the last fixed step. */
    carry: number;
    yaw: number;
    pitch: number;
    gait: Gait;
    /** Upward speed while off walkable ground, else zero. */
    rise: number;
    grounded: boolean;
}

/** A walker that can hand its walk on to another one, and must be disposed of. */
export interface PhysicsWalker extends Walker
{
    /** The walk as it is now. */
    stride: () => Stride;
    /** Goes on from a walk begun elsewhere, keeping its speed. Ground that lies a little higher or lower here is eased over by the eye. */
    resume: (stride: Stride) => void;
    dispose: () => void;
}

/** The `physics` walker in a world, standing at `start`. */
export function physicsWalker(physics: Pick<Physics, "jolt" | "world" | "gravity">, ground: Ground, start: Pose, feel: GaitFeel): PhysicsWalker
{
    const { jolt, world, gravity } = physics;
    const { height, radius, maxSlope, stepUp, stickDown, padding, slideAngle, slideShare, easeTime } = characterShape;

    const settings = new jolt.CharacterVirtualSettings();
    const offset = new jolt.Vec3(0, height / 2, 0);
    const turn = new jolt.Quat(0, 0, 0, 1);
    const capsule = new jolt.CapsuleShapeSettings(height / 2 - radius, radius);
    const placed = new jolt.RotatedTranslatedShapeSettings(offset, turn, capsule);
    const shapeResult = placed.Create();
    if (shapeResult.HasError()) {throw new Error(`Jolt could not build the walker: ${shapeResult.GetError().c_str()}`);}
    settings.mShape = shapeResult.Get();
    settings.mMaxSlopeAngle = maxSlope;
    settings.mCharacterPadding = padding;
    settings.mEnhancedInternalEdgeRemoval = true;
    // Only the lower hemisphere stands on things; a trunk touching the side is a wall.
    const up = new jolt.Vec3(0, 1, 0);
    const support = new jolt.Plane(up, -radius);
    settings.mSupportingVolume = support;
    const origin = new jolt.RVec3(start.x, ground.height(start.x, start.z), start.z);
    const character = new jolt.CharacterVirtual(settings, origin, turn, world.GetPhysicsSystem());

    const update = new jolt.ExtendedUpdateSettings();
    const stepUpBy = new jolt.Vec3(0, stepUp, 0);
    const stickBy = new jolt.Vec3(0, -stickDown, 0);
    update.mWalkStairsStepUp = stepUpBy;
    update.mStickToFloorStepDown = stickBy;
    // Destroying the decorated settings releases the capsule's settings with them; the character holds the shape.
    for (const object of [shapeResult, placed, offset, turn, up, support, origin, settings, stepUpBy, stickBy]) {jolt.destroy(object);}
    const broadPhase = new jolt.DefaultBroadPhaseLayerFilter(world.GetObjectVsBroadPhaseLayerFilter(), layerMoving);
    const objects = new jolt.DefaultObjectLayerFilter(world.GetObjectLayerPairFilter(), layerMoving);
    const bodyFilter = new jolt.BodyFilter();
    const shapeFilter = new jolt.ShapeFilter();
    const allocator = world.GetTempAllocator();
    const fall = new jolt.Vec3(0, -gravity, 0);
    const velocity = new jolt.Vec3(0, 0, 0);
    const position = new jolt.RVec3(0, 0, 0);
    const settle = new jolt.Vec3(0, -settleDepth, 0);

    let look = { yaw: start.yaw, pitch: start.pitch };
    let previous: [number, number, number] = [start.x, 0, start.z];
    let current: [number, number, number] = previous;
    let carry = 0;
    let gait = standing;
    // The eye's lag behind the feet over a step, in metres, and the feet's height under it.
    let lag = 0;
    let base = 0;

    const feet = (): [number, number, number] =>
    {
        const p = character.GetPosition();
        return [p.GetX(), p.GetY(), p.GetZ()];
    };
    const onGround = (): boolean => character.GetGroundState() === jolt.EGroundState_OnGround;
    const extended = (): void =>
    {
        character.ExtendedUpdate(stepSeconds, fall, update, broadPhase, objects, bodyFilter, shapeFilter, allocator);
    };

    // Turns a velocity that runs almost head-on into a wall it touches along that wall.
    const slide = (vx: number, vz: number): [number, number] =>
    {
        const speed = Math.hypot(vx, vz);
        if (speed === 0) {return [0, 0];}
        const contacts = character.GetActiveContacts();
        for (let i = 0; i < contacts.size(); i++)
        {
            const contact = contacts.at(i);
            const normal = contact.mContactNormal;
            if (!contact.mHadCollision || normal.GetY() > wallRise) {continue;}
            const across = Math.hypot(normal.GetX(), normal.GetZ());
            // The wall's normal, pointing at the character, and along it.
            const nx = normal.GetX() / across;
            const nz = normal.GetZ() / across;
            const into = -(vx * nx + vz * nz) / speed;
            if (into < Math.cos(slideAngle)) {continue;}
            const along = vx * -nz + vz * nx;
            const side = along < 0 ? -1 : 1;
            return [side * -nz * speed * slideShare - nx * speed * (1 - slideShare), side * nx * speed * slideShare - nz * speed * (1 - slideShare)];
        }
        return [vx, vz];
    };

    // One fixed step: the asked-for ground velocity, kept where it can stand, plus gravity off walkable ground. Returns whether it ran.
    const step = (vx: number, vz: number): boolean =>
    {
        const [x, y, z] = feet();
        const idle = vx === 0 && vz === 0;
        if (idle && onGround()) {return false;}
        // Where it may not stand, such as in water, keep only the part of the motion that stays off it.
        const [sx, sz] = slide(vx, vz);
        const candidates: [number, number][] = [[sx, sz], [sx, 0], [0, sz], [0, 0]];
        const [mx, mz] = candidates.find(([cx, cz]) => ground.canStand(x + cx * stepSeconds, z + cz * stepSeconds)) ?? [0, 0];
        velocity.Set(mx, 0, mz);
        const desired = character.CancelVelocityTowardsSteepSlopes(velocity);
        // On walkable ground the walker carries no fall speed; anywhere else gravity accumulates, so it slides off steep banks.
        const vertical = onGround() ? 0 : character.GetLinearVelocity().GetY();
        velocity.Set(desired.GetX(), vertical - gravity * stepSeconds, desired.GetZ());
        character.SetLinearVelocity(velocity);
        extended();
        const [nx, , nz] = feet();
        if (!ground.canStand(nx, nz))
        {
            position.Set(x, y, z);
            character.SetPosition(position);
            velocity.Set(0, 0, 0);
            character.SetLinearVelocity(velocity);
        }
        return true;
    };

    const place = (pose: Pose): void =>
    {
        position.Set(pose.x, ground.height(pose.x, pose.z) + placeLift, pose.z);
        character.SetPosition(position);
        velocity.Set(0, 0, 0);
        character.SetLinearVelocity(velocity);
        // Straight down onto whatever is there, so a placed pose keeps its x and z exactly.
        character.StickToFloor(settle, broadPhase, objects, bodyFilter, shapeFilter, allocator);
        character.RefreshContacts(broadPhase, objects, bodyFilter, shapeFilter, allocator);
        look = { yaw: pose.yaw, pitch: pose.pitch };
        gait = standing;
        lag = 0;
        base = feet()[1];
        // Jolt keeps positions in single precision; until the character moves, report the pose as given.
        current = [pose.x, base, pose.z];
        previous = current;
        carry = 0;
    };
    place(start);

    const resume = (stride: Stride): void =>
    {
        const [x, y, z] = stride.feet;
        position.Set(x, stride.grounded ? y + placeLift : y, z);
        character.SetPosition(position);
        velocity.Set(stride.gait.vx, stride.rise, stride.gait.vz);
        character.SetLinearVelocity(velocity);
        if (stride.grounded) {character.StickToFloor(settle, broadPhase, objects, bodyFilter, shapeFilter, allocator);}
        character.RefreshContacts(broadPhase, objects, bodyFilter, shapeFilter, allocator);
        look = { yaw: stride.yaw, pitch: stride.pitch };
        gait = stride.gait;
        base = feet()[1];
        lag = stride.lag + y - base;
        current = [x, base + lag, z];
        previous = [...stride.before];
        carry = stride.carry;
    };

    const blended = (): [number, number, number] =>
    {
        const t = carry / stepSeconds;
        return [0, 1, 2].map(i => (previous[i] ?? 0) + ((current[i] ?? 0) - (previous[i] ?? 0)) * t) as [number, number, number];
    };

    return {
        pose: () =>
        {
            const [x, , z] = blended();
            return { x, z, ...look };
        },
        eye: () =>
        {
            const [x, y, z] = blended();
            return [x, y + eyeHeight, z];
        },
        place,
        move: (delta, input, seconds) =>
        {
            const stepped = stepGait(gait, look.yaw + delta.yaw, input, seconds, feel);
            gait = stepped.gait;
            const turned = turnPose({ x: 0, z: 0, ...look }, delta.yaw + stepped.yaw, delta.pitch);
            look = { yaw: turned.yaw, pitch: turned.pitch };
            carry += Math.max(0, seconds);
            let count = 0;
            while (carry >= stepSeconds - tolerance && count < maxStepsPerMove)
            {
                previous = current;
                const wasGrounded = onGround();
                if (step(gait.vx, gait.vz))
                {
                    const [x, y, z] = feet();
                    // Rising or falling faster than the steepest walkable slope allows is a step, not a slope.
                    const allowed = Math.hypot(x - previous[0], z - previous[2]) * Math.tan(maxSlope);
                    const rise = y - base;
                    if (feel.ease && wasGrounded && onGround() && Math.abs(rise) > allowed) {lag -= rise - Math.sign(rise) * allowed;}
                    base = y;
                    current = [x, y, z];
                }
                lag = Math.abs(lag) < easeDone ? 0 : lag * Math.exp(-stepSeconds / easeTime);
                current = [current[0], base + lag, current[2]];
                carry -= stepSeconds;
                count += 1;
            }
            carry = Math.min(Math.max(carry, 0), stepSeconds);
        },
        grounded: onGround,
        stride: () => ({
            feet: [current[0], base, current[2]],
            before: previous,
            lag,
            carry,
            ...look,
            gait,
            rise: onGround() ? 0 : character.GetLinearVelocity().GetY(),
            grounded: onGround(),
        }),
        resume,
        dispose: () =>
        {
            for (const object of [character, update, broadPhase, objects, bodyFilter, shapeFilter, fall, velocity, position, settle]) {jolt.destroy(object);}
        },
    };
}
