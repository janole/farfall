import type { PhysicsWalker } from "../stillpine/character.ts";
import { physicsWalker } from "../stillpine/character.ts";
import type { Bob, GaitFeel } from "../stillpine/gait.ts";
import { defaultFeel, stepBob, stillBob } from "../stillpine/gait.ts";
import type { Head } from "../stillpine/head.ts";
import { headPose, stepHead, stillHead } from "../stillpine/head.ts";
import type { Jolt } from "../stillpine/physics.ts";
import type { Solid } from "../stillpine/solids.ts";
import type { Pose, WalkInput } from "../stillpine/walker.ts";
import type { WorldVec } from "../world.ts";
import type { Footing, FootingRequest } from "./footing.ts";
import type { Axes, Place, WalkFrame } from "./frame.ts";
import { axesAt, fromFrame, makeFrame, toFrame, yawAlong } from "./frame.ts";
import type { WalkGround } from "./walk-ground.ts";
import { makeWalkGround, reach } from "./walk-ground.ts";

// A walk on a planet, of any length: Stillpine's walker, gait and head on the ground of a flat frame
// (src/walking/walk-ground.ts). Once it has come some way from the middle of its frame, a new one is
// made round it, and when that one has its ground the walk goes on there in mid-step, with its place,
// heading and speed. Positions in and out are relative to the planet's centre, in metres. Pure but
// for the Jolt it is given, so it runs in Node.

/** How far from the middle of its frame a walk goes before the next one is made, in metres. */
const frameReach = 200;

/** Where the walker's eye is and how it looks, relative to the planet's centre. */
export interface WalkView
{
    position: WorldVec;
    /** Upright axes there; the angles turn from them, yaw first, then pitch, then roll. */
    axes: Axes;
    yaw: number;
    pitch: number;
    roll: number;
}

/** What walks cost, in milliseconds: the worst since they were last read, and means where they are many. */
export interface WalkCosts
{
    /** One frame's walking and physics together. */
    step: { mean: number; worst: number };
    /** One fixed step of the physics world alone. */
    physics: { mean: number; worst: number };
    /** One square of ground: sampling it in the worker and putting it into the physics. */
    sampled: { mean: number; worst: number };
    added: { mean: number; worst: number };
    /** Going over to a new frame. */
    moved: { mean: number; worst: number };
}

/** A walk, or the ground made ready for one before it starts. */
export interface Walk
{
    /** Takes over an answer from the worker. */
    take: (footing: Footing) => void;
    /** Has the ground round a position brought in while nobody walks yet; call once per frame. */
    prepare: (at: WorldVec) => void;
    /** Whether somebody could start at a position: the ground is there, and it is no water. */
    ready: (at: WorldVec) => boolean;
    canStand: (at: WorldVec) => boolean;
    /** Starts walking at a position on the ground, looking along a direction; the solids are built for each frame. */
    start: (at: WorldVec, along: WorldVec, solids: (frame: WalkFrame) => readonly Solid[]) => void;
    /** Walks on for some seconds. */
    step: (look: { yaw: number; pitch: number }, input: WalkInput, seconds: number) => void;
    /** The eye, once walking. */
    view: () => WalkView;
    /** Where the walker stands in its frame, for the checks. */
    pose: () => Pose;
    /** How many times it has moved on to a new frame. */
    moves: () => number;
    /** What it cost since this was last read. */
    costs: () => WalkCosts;
    dispose: () => void;
}

/** What a walk needs from outside. */
export interface WalkOptions
{
    /** The body's index, for the worker. */
    body: number;
    gravity: number;
    /** Where the walk will start, about. */
    at: WorldVec;
    ask: (request: FootingRequest) => void;
    feel?: GaitFeel;
}

function tally()
{
    let [count, sum, worst] = [0, 0, 0];
    return {
        add: (value: number): void =>
        {
            count++;
            sum += value;
            worst = Math.max(worst, value);
        },
        read: (): { mean: number; worst: number } =>
        {
            const read = { mean: count ? sum / count : 0, worst };
            [count, sum, worst] = [0, 0, 0];
            return read;
        },
    };
}

let lastId = 0;

/** Makes the ground ready for a walk. */
export function makeWalk(jolt: Jolt, { body, gravity, at, ask, feel = defaultFeel() }: WalkOptions): Walk
{
    const costs = { step: tally(), physics: tally(), sampled: tally(), added: tally(), moved: tally() };
    let solidsIn: (frame: WalkFrame) => readonly Solid[] = () => [];
    const lay = (frame: WalkFrame): WalkGround & { id: number } =>
    {
        const id = ++lastId;
        return { id, ...makeWalkGround(jolt, { id, body, frame, gravity, solids: solidsIn(frame), ask, onAdded: costs.added.add }) };
    };
    let here = lay(makeFrame(at));
    let next: ReturnType<typeof lay> | null = null;
    let walker: PhysicsWalker | null = null;
    let bob: Bob = stillBob;
    let head: Head = stillHead;
    let moves = 0;

    const placeOf = (position: WorldVec, { frame } = here): [number, number] =>
    {
        const [x, , z] = toFrame(frame, position);
        return [x, z];
    };
    const walking = (): PhysicsWalker =>
    {
        if (!walker) {throw new Error("Nobody is walking yet.");}
        return walker;
    };

    // Goes on in the new frame. Its heights and bearings are the old one's, so only places change.
    const moveOn = (from: PhysicsWalker, to: ReturnType<typeof lay>): void =>
    {
        const start = performance.now();
        const carried = (place: Readonly<Place>): Place => toFrame(to.frame, fromFrame(here.frame, place));
        const stride = from.stride();
        const [feet, before] = [carried([...stride.feet]), carried([...stride.before])];
        const { yaw, pitch } = stride;
        walker = physicsWalker(to.physics, to.ground, { x: feet[0], z: feet[2], yaw, pitch }, feel);
        walker.resume({ ...stride, feet, before });
        from.dispose();
        here.dispose();
        here = to;
        next = null;
        moves++;
        costs.moved.add(performance.now() - start);
    };

    return {
        take: footing =>
        {
            const ground = [here, next].find(each => each?.id === footing.id);
            if (!ground) {return;}
            costs.sampled.add(footing.milliseconds);
            ground.take(footing);
        },
        prepare: position => { here.follow(...placeOf(position)); },
        ready: position => here.ready(...placeOf(position)),
        canStand: position => here.ground.canStand(...placeOf(position)),
        start: (position, along, solids) =>
        {
            solidsIn = solids;
            here.furnish(solids(here.frame));
            const [x, z] = placeOf(position);
            const yaw = yawAlong(axesAt(here.frame, x, z), along);
            walker = physicsWalker(here.physics, here.ground, { x, z, yaw, pitch: 0 }, feel);
            [bob, head] = [stillBob, stillHead];
        },
        step: (look, input, seconds) =>
        {
            const start = performance.now();
            const current = walking();
            const before = current.pose();
            current.move(look, input, seconds);
            const taken = here.physics.steps();
            here.physics.advance(seconds);
            for (const time of here.physics.steps() > taken ? here.physics.stepTimes().slice(taken - here.physics.steps()) : []) {costs.physics.add(time);}
            const after = current.pose();
            const [dx, dz] = [after.x - before.x, after.z - before.z];
            bob = stepBob(bob, Math.hypot(dx, dz), current.grounded(), seconds);
            head = stepHead(head, bob, { eyeY: current.eye()[1], yaw: after.yaw, dx, dz }, feel, seconds);
            here.follow(after.x, after.z);
            if (!next && Math.hypot(after.x, after.z) > frameReach) {next = lay(makeFrame(fromFrame(here.frame, [after.x, 0, after.z]), here.frame));}
            if (next)
            {
                const place = placeOf(fromFrame(here.frame, [after.x, 0, after.z]), next);
                next.follow(...place);
                if (next.ready(...place, reach.load)) {moveOn(current, next);}
            }
            costs.step.add(performance.now() - start);
        },
        view: () =>
        {
            const { x, z, yaw, pitch } = walking().pose();
            const [, y] = walking().eye();
            const moved = headPose(head, bob, feel, pitch);
            // Right is (cos, -sin) in x and z.
            const place: Place = [x + Math.cos(yaw) * moved.right + moved.forwardX, y + moved.up, z - Math.sin(yaw) * moved.right + moved.forwardZ];
            return { position: fromFrame(here.frame, place), axes: axesAt(here.frame, x, z), yaw: yaw + moved.yaw, pitch: pitch + moved.pitch, roll: moved.roll };
        },
        pose: () => walking().pose(),
        moves: () => moves,
        costs: () => ({ step: costs.step.read(), physics: costs.physics.read(), sampled: costs.sampled.read(), added: costs.added.read(), moved: costs.moved.read() }),
        dispose: () =>
        {
            walker?.dispose();
            here.dispose();
            next?.dispose();
        },
    };
}
