import type initJolt from "jolt-physics/wasm";

import type { Solid } from "./solids.ts";
import { eulerQuaternion, stoneHull } from "./solids.ts";

// The physics world of a walk, in Jolt Physics (https://github.com/jrouwe/JoltPhysics.js, MIT). It
// knows nothing about the game around it: the ground comes as height samples, all at once, tile by
// tile (`addTile`) or both, and gravity, solids and further object layers as options.
// Solids are grouped into one static compound per 16 m tile, so thousands of colliders cost a few
// hundred bodies in the broad phase, and a change to one rebuilds only its compound. The world steps at a fixed
// 60 Hz whatever the frame rate, and bodies report positions interpolated between the last two
// steps. It takes the loaded Jolt module rather than loading it, so Node tests build the same world
// as the page; `jolt.ts` loads it in the browser.

/** The loaded Jolt module. */
export type Jolt = Awaited<ReturnType<typeof initJolt>>;

/**
 * Ground heights in metres, row-major along x then z, `count` per side from `origin` every `spacing` metres.
 * `count` is even, for Jolt's blocks, and the last row and column only pad: the ground ends one sample before them.
 */
export interface GroundSamples
{
    heights: Float32Array;
    count: number;
    spacing: number;
    origin: { x: number; z: number };
}

/** A dynamic body the world tracks, with its position blended to the frame. */
export interface Probe
{
    /** Position in metres, interpolated between the last two steps. */
    position: () => [number, number, number];
    /** Whether Jolt has put the body to sleep, having come to rest. */
    resting: () => boolean;
}

/** What a ray met: a solid as it is now, the ground or another body, and its object layer. */
export interface Contact<S extends Solid = Solid>
{
    x: number;
    y: number;
    z: number;
    on: S | "ground" | "body";
    layer: number;
}

/** Object layers a game adds to `layerStatic` and `layerMoving`, numbered from `firstFreeLayer`. */
export interface ExtraLayers<S extends Solid = Solid>
{
    /** How many it adds. */
    count: number;
    /** Those among them that hold solids and never move. */
    still: readonly number[];
    /** The pairs that collide, besides what moves with itself and with `layerStatic`. */
    meetings: readonly (readonly [number, number])[];
    /** The layer a solid belongs to: `layerStatic` or one of `still`. */
    of: (solid: S) => number;
}

/** What a world starts with; without any of it, it is empty and under Earth's gravity. */
export interface PhysicsOptions<S extends Solid = Solid>
{
    /** Downward pull in metres per second squared. */
    gravity?: number;
    /** Ground that is always there, besides any streamed tiles. */
    ground?: GroundSamples;
    /** Solids that are always there. */
    solids?: readonly S[];
    /** What is left of a solid now, asked again by `refresh`. */
    standing?: (solid: S) => readonly S[];
    layers?: ExtraLayers<S>;
}

/** The physics world and its fixed-step clock. */
export interface Physics<S extends Solid = Solid>
{
    /** The Jolt module and world, for modules that add their own kind of body, such as the walker's character. */
    jolt: Jolt;
    world: InstanceType<Jolt["JoltInterface"]>;
    /** Length of one step in seconds. */
    stepSeconds: number;
    /** Downward pull in metres per second squared, for whatever moves by itself, such as the walker. */
    gravity: number;
    /** Tiles the solids it started with were grouped into, and how many solids those were. */
    bodies: number;
    solids: number;
    /** Steps taken so far. */
    steps: () => number;
    /** How far the frame lies between the last step and the next, from zero to one. */
    blend: () => number;
    /** Takes as many whole steps as fit into the elapsed time plus what was left over last time. */
    advance: (seconds: number, beforeStep?: () => void) => void;
    /** Takes exactly one step. */
    step: () => void;
    /** Milliseconds of CPU time for each of the most recent steps, oldest first. */
    stepTimes: () => number[];
    /** Drops a 20 cm box with its centre at a position. */
    dropBox: (x: number, y: number, z: number) => Probe;
    /**
     * Adds a streamed height field and the solids on it, returning the release for both. Nothing that
     * rests on a tile notices when it goes, so release only tiles that nothing stands on.
     */
    addTile: (samples: GroundSamples, solids: readonly S[]) => () => void;
    /** Calls `hook` before every step. */
    onStep: (hook: () => void) => void;
    /** Switches one of the collisions listed in `meetings` off, or on again. */
    collide: (a: number, b: number, on: boolean) => void;
    /** The solids that match, as they were added. */
    find: <T extends S>(match: (solid: S) => solid is T) => T[];
    /** The solid with an id, as it was added. */
    solid: (id: string) => S | undefined;
    /** The first thing the walker would bump into along a ray, `reach` metres in a unit direction. The walker itself is not in the way. */
    ray: (from: readonly [number, number, number], along: readonly [number, number, number], reach: number) => Contact<S> | undefined;
    /** Rebuilds the compounds holding these solids after `standing` changed its answer for them. */
    refresh: (ids: ReadonlySet<string>) => void;
    /** Frees the world and everything in it. */
    dispose: () => void;
}

const stepSeconds = 1 / 60;
// A long stall must not turn into a burst of catch-up steps.
const maxStepsPerAdvance = 6;
// Frame times summed in floating point fall a hair short of a whole step.
const tolerance = 1e-9;
const tileSize = 16;
const recentSteps = 600;
// Stones are centimetres across; Jolt's default rounding of 5 cm would swallow them.
const stoneConvexRadius = 0.004;
const stumpConvexRadius = 0.02;
// A solid can hold up something this long, such as a felled tree, which has to wake when it goes.
const wakeReach = 25;
const earthGravity = 9.81;
/** The object layer of the ground and of solids nothing passes through. */
export const layerStatic = 0;
/** The object layer of what moves and gives way to nothing slim: the walker, dropped boxes and light vehicles. */
export const layerMoving = 1;
/** Where a game's own object layers start. */
export const firstFreeLayer = 2;

/** Solids around a place that share one static compound per object layer, and those bodies while any of them stands. */
interface Group<S extends Solid>
{
    x: number;
    z: number;
    solids: readonly S[];
    parts: Map<number, { members: readonly S[]; body: number }>;
}

/** Builds a world, empty unless the options give it ground and solids. */
export function createPhysics<S extends Solid = Solid>(jolt: Jolt, options: PhysicsOptions<S> = {}): Physics<S>
{
    const { gravity = earthGravity, ground, solids = [], standing = (solid: S): readonly S[] => [solid], layers } = options;
    const layerOf = layers?.of ?? (() => layerStatic);
    const stillLayers = [layerStatic, ...layers?.still ?? []];
    const layerCount = firstFreeLayer + (layers?.count ?? 0);
    const settings = new jolt.JoltSettings();
    const pairs = new jolt.ObjectLayerPairFilterTable(layerCount);
    for (const [a, b] of [[layerStatic, layerMoving], [layerMoving, layerMoving], ...layers?.meetings ?? []] as const) {pairs.EnableCollision(a, b);}
    const broadPhase = new jolt.BroadPhaseLayerInterfaceTable(layerCount, 2);
    const [resting, moving] = [new jolt.BroadPhaseLayer(0), new jolt.BroadPhaseLayer(1)];
    for (let layer = 0; layer < layerCount; layer++) {broadPhase.MapObjectToBroadPhaseLayer(layer, stillLayers.includes(layer) ? resting : moving);}
    for (const object of [resting, moving]) {jolt.destroy(object);}
    settings.mObjectLayerPairFilter = pairs;
    settings.mBroadPhaseLayerInterface = broadPhase;
    settings.mObjectVsBroadPhaseLayerFilter = new jolt.ObjectVsBroadPhaseLayerFilterTable(broadPhase, 2, pairs, layerCount);
    const world = new jolt.JoltInterface(settings);
    jolt.destroy(settings);
    const system = world.GetPhysicsSystem();
    const bodies = system.GetBodyInterface();
    const pull = new jolt.Vec3(0, -gravity, 0);
    system.SetGravity(pull);
    jolt.destroy(pull);

    const addStatic = (shape: InstanceType<Jolt["Shape"]>, x: number, y: number, z: number, layer = layerStatic) =>
    {
        const position = new jolt.RVec3(x, y, z);
        const rotation = new jolt.Quat(0, 0, 0, 1);
        const creation = new jolt.BodyCreationSettings(shape, position, rotation, jolt.EMotionType_Static, layer);
        const id = bodies.CreateAndAddBody(creation, jolt.EActivation_DontActivate).GetIndexAndSequenceNumber();
        for (const object of [creation, position, rotation]) {jolt.destroy(object);}
        shape.Release();
        return id;
    };

    const removeStatic = (index: number) =>
    {
        const id = new jolt.BodyID(index);
        bodies.RemoveBody(id);
        bodies.DestroyBody(id);
        jolt.destroy(id);
    };

    // Which compounds a changeable solid is in, also while it is gone.
    const groups = new Map<string, Group<S>>();
    const gathered = new Set<Group<S>>();
    const fill = (group: Group<S>) =>
    {
        const left = group.solids.flatMap(standing);
        for (const layer of stillLayers)
        {
            const before = group.parts.get(layer);
            const members = left.filter(solid => layerOf(solid) === layer);
            // A change in one layer leaves the solids of the others as they are.
            if (members.length === (before?.members.length ?? 0) && members.every((solid, i) => solid === before?.members[i])) {continue;}
            if (before) {removeStatic(before.body);}
            group.parts.delete(layer);
            if (members.length) {group.parts.set(layer, { members, body: addStatic(compound(jolt, members, group.x, group.z), group.x, 0, group.z, layer) });}
        }
    };
    const addGroup = (members: readonly S[], x: number, z: number) =>
    {
        const group: Group<S> = { x, z, solids: members, parts: new Map() };
        gathered.add(group);
        fill(group);
        for (const { id } of members) {if (id !== undefined) {groups.set(id, group);}}
        return group;
    };

    // Jolt leaves sleeping bodies alone when what they lean on goes.
    const wake = ({ solids: members }: Group<S>) =>
    {
        const xs = members.map(({ x }) => x);
        const zs = members.map(({ z }) => z);
        const low = new jolt.Vec3(Math.min(...xs) - wakeReach, -1000, Math.min(...zs) - wakeReach);
        const high = new jolt.Vec3(Math.max(...xs) + wakeReach, 1000, Math.max(...zs) + wakeReach);
        const box = new jolt.AABox(low, high);
        const anyBroad = new jolt.BroadPhaseLayerFilter();
        const anyLayer = new jolt.ObjectLayerFilter();
        bodies.ActivateBodiesInAABox(box, anyBroad, anyLayer);
        for (const object of [low, high, box, anyBroad, anyLayer]) {jolt.destroy(object);}
    };

    if (ground) {addStatic(heightField(jolt, ground), 0, 0, 0);}

    const tiles = new Map<string, S[]>();
    for (const solid of solids)
    {
        const key = `${String(Math.floor(solid.x / tileSize))},${String(Math.floor(solid.z / tileSize))}`;
        const tile = tiles.get(key) ?? [];
        tile.push(solid);
        tiles.set(key, tile);
    }
    for (const tile of tiles.values())
    {
        const first = tile[0];
        if (!first) {continue;}
        const cx = (Math.floor(first.x / tileSize) + 0.5) * tileSize;
        const cz = (Math.floor(first.z / tileSize) + 0.5) * tileSize;
        addGroup(tile, cx, cz);
    }
    system.OptimizeBroadPhase();

    let taken = 0;
    let carry = 0;
    const times: number[] = [];
    const tracked: { id: InstanceType<Jolt["BodyID"]>; previous: [number, number, number]; current: [number, number, number] }[] = [];
    const read = (id: InstanceType<Jolt["BodyID"]>): [number, number, number] =>
    {
        const p = bodies.GetPosition(id);
        return [p.GetX(), p.GetY(), p.GetZ()];
    };

    const hooks: (() => void)[] = [];
    const step = (): void =>
    {
        for (const hook of hooks) {hook();}
        const before = performance.now();
        world.Step(stepSeconds, 1);
        times.push(performance.now() - before);
        if (times.length > recentSteps) {times.shift();}
        taken += 1;
        for (const body of tracked)
        {
            body.previous = body.current;
            body.current = read(body.id);
        }
    };

    const query = system.GetNarrowPhaseQuery();
    const rays = {
        settings: new jolt.RayCastSettings(),
        broad: new jolt.DefaultBroadPhaseLayerFilter(world.GetObjectVsBroadPhaseLayerFilter(), layerMoving),
        layers: new jolt.DefaultObjectLayerFilter(world.GetObjectLayerPairFilter(), layerMoving),
        bodies: new jolt.BodyFilter(),
        shapes: new jolt.ShapeFilter(),
    };
    const ray: Physics<S>["ray"] = ([x, y, z], [dx, dy, dz], reach) =>
    {
        const origin = new jolt.RVec3(x, y, z);
        const along = new jolt.Vec3(dx * reach, dy * reach, dz * reach);
        const cast = new jolt.RRayCast(origin, along);
        const closest = new jolt.CastRayClosestHitCollisionCollector();
        query.CastRay(cast, rays.settings, closest, rays.broad, rays.layers, rays.bodies, rays.shapes);
        let contact: Contact<S> | undefined;
        if (closest.HadHit())
        {
            const { mBodyID: body, mFraction: share, mSubShapeID2: part } = closest.mHit;
            const index = body.GetIndexAndSequenceNumber();
            const layer = bodies.GetObjectLayer(body);
            const held = [...gathered].flatMap(({ parts }) => [...parts.values()]).find(entry => entry.body === index);
            contact = {
                x: x + dx * reach * share,
                y: y + dy * reach * share,
                z: z + dz * reach * share,
                on: held?.members[bodies.GetShape(body).GetSubShapeUserData(part)] ?? (layer === layerStatic ? "ground" : "body"),
                layer,
            };
        }
        for (const object of [origin, along, cast, closest]) {jolt.destroy(object);}
        return contact;
    };

    return {
        jolt,
        world,
        stepSeconds,
        gravity,
        bodies: tiles.size,
        solids: solids.length,
        steps: () => taken,
        blend: () => carry / stepSeconds,
        advance: (seconds, beforeStep) =>
        {
            carry += Math.max(0, seconds);
            let count = 0;
            while (carry >= stepSeconds - tolerance && count < maxStepsPerAdvance)
            {
                beforeStep?.();
                step();
                carry -= stepSeconds;
                count += 1;
            }
            carry = Math.min(Math.max(carry, 0), stepSeconds);
        },
        step,
        stepTimes: () => [...times],
        addTile: (samples, members) =>
        {
            const field = addStatic(heightField(jolt, samples), 0, 0, 0);
            const group = addGroup(members, samples.origin.x, samples.origin.z);
            return () =>
            {
                // Already released, or gone with the world.
                if (!gathered.delete(group)) {return;}
                removeStatic(field);
                for (const { body } of group.parts.values()) {removeStatic(body);}
                for (const { id } of members) {if (id !== undefined && groups.get(id) === group) {groups.delete(id);}}
            };
        },
        onStep: hook => { hooks.push(hook); },
        collide: (a, b, on) =>
        {
            if (on) {pairs.EnableCollision(a, b);}
            else {pairs.DisableCollision(a, b);}
        },
        find: match => [...gathered].flatMap(({ solids: members }) => members.filter(match)),
        solid: id => groups.get(id)?.solids.find(solid => solid.id === id),
        ray,
        refresh: ids =>
        {
            const touched = new Set([...ids].map(id => groups.get(id)));
            for (const group of touched)
            {
                if (!group) {continue;}
                fill(group);
                wake(group);
            }
        },
        dispose: () =>
        {
            for (const body of tracked)
            {
                bodies.RemoveBody(body.id);
                bodies.DestroyBody(body.id);
                jolt.destroy(body.id);
            }
            tracked.length = 0;
            gathered.clear();
            groups.clear();
            for (const object of Object.values(rays)) {jolt.destroy(object);}
            jolt.destroy(world);
        },
        dropBox: (x, y, z) =>
        {
            const half = new jolt.Vec3(0.1, 0.1, 0.1);
            const box = created(jolt, new jolt.BoxShapeSettings(half, 0.02));
            const position = new jolt.RVec3(x, y, z);
            const rotation = new jolt.Quat(0, 0, 0, 1);
            const creation = new jolt.BodyCreationSettings(box, position, rotation, jolt.EMotionType_Dynamic, layerMoving);
            // The binding returns one shared BodyID object from every call; keep a copy.
            const id = new jolt.BodyID(bodies.CreateAndAddBody(creation, jolt.EActivation_Activate).GetIndexAndSequenceNumber());
            for (const object of [creation, position, rotation, half]) {jolt.destroy(object);}
            box.Release();
            const body = { id, previous: read(id), current: read(id) };
            tracked.push(body);
            return {
                position: () =>
                {
                    const t = carry / stepSeconds;
                    return [0, 1, 2].map(i => (body.previous[i] ?? 0) + ((body.current[i] ?? 0) - (body.previous[i] ?? 0)) * t) as [number, number, number];
                },
                resting: () => !bodies.IsActive(id),
            };
        },
    };
}

function heightField(jolt: Jolt, { heights, count, origin, spacing }: GroundSamples)
{
    const settings = new jolt.HeightFieldShapeSettings();
    settings.mOffset.Set(origin.x, 0, origin.z);
    settings.mScale.Set(spacing, 1, spacing);
    settings.mSampleCount = count;
    settings.mHeightSamples.resize(heights.length);
    // The last row and column only pad Jolt's even block count. Its no-collision
    // sentinel prevents a half-metre strip overlapping the next body's triangles.
    const data = new Float32Array(jolt.HEAPF32.buffer, jolt.getPointer(settings.mHeightSamples.data()), heights.length);
    data.set(heights);
    for (let i = 0; i < count; i++)
    {
        data[i * count + count - 1] = data[(count - 1) * count + i] = 3.4028234663852886e38;
    }
    return created(jolt, settings);
}

function compound(jolt: Jolt, solids: readonly Solid[], cx: number, cz: number)
{
    const settings = new jolt.StaticCompoundShapeSettings();
    for (const [i, solid] of solids.entries())
    {
        let part: InstanceType<Jolt["ConvexShapeSettings"]>;
        let [x, z] = [solid.x, solid.z];
        let y = "y" in solid ? solid.y : 0;
        let turn: [number, number, number, number] = [0, 0, 0, 1];
        if (solid.kind === "trunk")
        {
            part = new jolt.TaperedCapsuleShapeSettings(solid.length / 2, solid.topRadius, solid.bottomRadius);
            y += solid.length / 2;
        }
        else if (solid.kind === "stump")
        {
            part = new jolt.CylinderShapeSettings(solid.length / 2, solid.radius, Math.min(stumpConvexRadius, solid.radius / 2));
            y += solid.length / 2;
        }
        else if (solid.kind === "log")
        {
            const { from, to, radii } = solid;
            const [ax, ay, az] = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
            const length = Math.hypot(ax, ay, az);
            part = new jolt.TaperedCapsuleShapeSettings(length / 2, radii[1], radii[0]);
            [x, y, z] = [from[0] + ax / 2, from[1] + ay / 2, from[2] + az / 2];
            // The shortest turn from upright; straight down does not come up.
            const w = Math.sqrt(Math.max(1e-6, (1 + ay / length) / 2));
            turn = [az / length / (2 * w), 0, -ax / length / (2 * w), w];
        }
        else
        {
            const hull = new jolt.ConvexHullShapeSettings();
            const loose = solid.kind === "debris";
            if (!loose) {turn = eulerQuaternion(solid.rotation);}
            for (const [px, py, pz] of loose ? solid.points.map(([ax, ay, az]) => [ax - solid.x, ay, az - solid.z] as const) : stoneHull(solid))
            {
                const point = new jolt.Vec3(px, py, pz);
                hull.mPoints.push_back(point);
                jolt.destroy(point);
            }
            hull.mMaxConvexRadius = stoneConvexRadius;
            part = hull;
        }
        // Tells a ray which of the solids it met.
        part.mUserData = i;
        const position = new jolt.Vec3(x - cx, y, z - cz);
        const rotation = new jolt.Quat(...turn);
        settings.AddShape(position, rotation, part, 0);
        jolt.destroy(position);
        jolt.destroy(rotation);
    }
    return created(jolt, settings);
}

/** Builds a shape and keeps one reference to it, for the caller to release once a body holds it. */
export function created(jolt: Jolt, settings: InstanceType<Jolt["ShapeSettings"]>)
{
    const result = settings.Create();
    if (result.HasError())
    {
        const reason = result.GetError().c_str();
        for (const object of [result, settings]) {jolt.destroy(object);}
        throw new Error(`Jolt could not build a shape: ${reason}`);
    }
    const shape = result.Get();
    shape.AddRef();
    jolt.destroy(result);
    jolt.destroy(settings);
    return shape;
}
