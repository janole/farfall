import assert from "node:assert/strict";
import { test } from "node:test";

import initJolt from "jolt-physics/wasm";

import { characterShape, physicsWalker } from "../src/stillpine/character.ts";
import { createPhysics, firstFreeLayer, layerMoving, layerStatic } from "../src/stillpine/physics.ts";
import { eyeHeight, simpleWalker } from "../src/stillpine/walker.ts";

// The physics world and both walkers on ground that belongs to no game: a world that starts empty
// and gets its ground from streamed tiles, a `Ground` of two functions, and any gravity.

const jolt = await initJolt();
const forward = { forward: 1, strafe: 0, turn: 0, run: false };
const still = { ...forward, forward: 0 };
const instant = { momentum: false, bob: 0, ease: false };
const noLook = { yaw: 0, pitch: 0 };
const rolling = (x, z) => 0.6 * Math.sin(x / 7) + 0.8 * Math.cos(z / 9);
const tileMetres = 32;
const spacing = 0.5;

/** A square tile of ground from a height function: its corners, and one more sample to pad an even count. */
function tile(height, x0, z0)
{
    const count = tileMetres / spacing + 2;
    const heights = new Float32Array(count * count);
    for (let j = 0; j < count; j++)
    {
        for (let i = 0; i < count; i++) {heights[i + j * count] = height(x0 + i * spacing, z0 + j * spacing);}
    }
    return { heights, count, spacing, origin: { x: x0, z: z0 } };
}

/** An empty world with four tiles round the origin, cleaned up after the test. */
function world(t, height, options = {}, solids = [])
{
    const physics = createPhysics(jolt, options);
    const releases = [[-1, -1], [0, -1], [-1, 0], [0, 0]].map(([i, j]) =>
        physics.addTile(tile(height, i * tileMetres, j * tileMetres), i === 0 && j === -1 ? solids : []));
    t.after(() => physics.dispose());
    return { physics, releases, ground: { height, canStand: () => true } };
}

function walk(walker, seconds, input = forward)
{
    const path = [];
    for (let i = 0; i < Math.round(seconds * 60); i++)
    {
        walker.move(noLook, input, 1 / 60);
        path.push(walker.eye());
    }
    return path;
}

test("a world can start empty, take its ground in tiles and give it back", t =>
{
    const { physics, releases, ground } = world(t, rolling);
    const system = physics.world.GetPhysicsSystem();
    assert.equal(physics.bodies, 0);
    assert.equal(system.GetNumBodies(), 4);
    const walker = physicsWalker(physics, ground, { x: 2, z: 14, yaw: 0.2, pitch: 0 }, instant);
    const path = walk(walker, 20);
    assert.ok(path.at(-1)[2] < -10, "never crossed onto the next tile");
    for (const [x, y, z] of path) {assert.ok(Math.abs(y - eyeHeight - rolling(x, z)) < 0.06, `off the ground at ${x}, ${z}`);}
    walker.dispose();
    for (const release of releases) {release();}
    assert.equal(system.GetNumBodies(), 0);
    physics.addTile(tile(rolling, 0, 0), []);
    releases[0]();
    assert.equal(system.GetNumBodies(), 1, "a second release took another tile's ground");
});

test("both walkers stop where the ground says they cannot stand", t =>
{
    const { physics } = world(t, () => 0);
    const ground = { height: () => 0, canStand: (x, z) => z > -5 };
    const start = { x: 0, z: 0, yaw: 0, pitch: 0 };
    const walkers = [physicsWalker(physics, ground, start, instant), simpleWalker(ground, start, [], instant)];
    for (const walker of walkers)
    {
        walk(walker, 6);
        const { z } = walker.pose();
        assert.ok(z > -5 && z < -4.9, `stopped at ${z}`);
    }
    walkers[0].dispose();
});

test("bodies and the walker fall with the world's gravity", t =>
{
    const drop = 4;
    for (const gravity of [undefined, 1.62])
    {
        const { physics } = world(t, () => 0, { gravity });
        const pull = gravity ?? 9.81;
        assert.equal(physics.gravity, pull);
        const box = physics.dropBox(5, 10, 5);
        // Placed over ground that is higher than what is there, the walker falls.
        const walker = physicsWalker(physics, { height: () => drop, canStand: () => true }, { x: 0, z: 0, yaw: 0, pitch: 0 }, instant);
        const seconds = 0.6;
        const top = walker.eye()[1];
        for (let i = 0; i < seconds * 60; i++)
        {
            physics.step();
            walker.move(noLook, still, 1 / 60);
        }
        const fall = pull * seconds ** 2 / 2;
        assert.ok(Math.abs(10 - box.position()[1] - fall) < fall * 0.06, `the box fell ${10 - box.position()[1]} m, not ${fall} m`);
        assert.ok(Math.abs(top - walker.eye()[1] - fall) < fall * 0.06, `the walker fell ${top - walker.eye()[1]} m, not ${fall} m`);
        walk(walker, 4, still);
        assert.ok(walker.grounded() && Math.abs(walker.eye()[1] - eyeHeight) < 0.03, "never landed");
        walker.dispose();
    }
});

test("a walk goes on in another world without a jolt", t =>
{
    const run = { ...forward, run: true };
    const start = { x: 2, z: 14, yaw: 0.2, pitch: 0.1 };
    const shift = { x: -4, z: -9 };
    // The other world has the same ground elsewhere, a little higher, as another grid of samples gives it.
    const there = (x, z) => rolling(x - shift.x, z - shift.z) + 0.03;
    const [first, second, straight] = [world(t, rolling), world(t, there), world(t, rolling)];
    const [from, whole] = [first, straight].map(({ physics, ground }) => physicsWalker(physics, ground, start, { ...instant, momentum: true, ease: true }));
    const to = physicsWalker(second.physics, second.ground, { x: 0, z: 0, yaw: 0, pitch: 0 }, { ...instant, momentum: true, ease: true });
    // Between two fixed steps, as a frame mostly is.
    const go = (walker, seconds) =>
    {
        const path = [];
        for (let i = 0; i < seconds * 100; i++)
        {
            walker.move(noLook, run, 1 / 100);
            path.push(walker.eye());
        }
        return path;
    };
    const wanted = go(whole, 4);
    go(from, 2);
    const eye = from.eye();
    const { feet: [x, y, z], before: [bx, by, bz], ...rest } = from.stride();
    to.resume({ ...rest, feet: [x + shift.x, y, z + shift.z], before: [bx + shift.x, by, bz + shift.z] });
    to.eye().forEach((at, i) => assert.ok(Math.abs(at - eye[i] - [shift.x, 0, shift.z][i]) < 1e-5, `the eye moved to ${at} from ${eye[i]}`));
    assert.deepEqual([to.pose().yaw, to.pose().pitch, to.grounded()], [start.yaw, start.pitch, true]);
    let last = eye[1];
    for (const [i, [px, py, pz]] of go(to, 2).entries())
    {
        const [wx, , wz] = wanted[200 + i];
        assert.ok(Math.hypot(px - shift.x - wx, pz - shift.z - wz) < 0.02, `${i} frames on it was ${Math.hypot(px - shift.x - wx, pz - shift.z - wz)} m off the walk`);
        assert.ok(Math.abs(py - last) < 0.02, `the eye jumped by ${py - last} m`);
        last = py;
    }
    for (const walker of [from, whole, to]) {walker.dispose();}
});

test("on a slope of 35° the walker climbs, on one of 45° it does not", t =>
{
    for (const [degrees, climbs] of [[35, true], [45, false]])
    {
        const slope = Math.tan(degrees * Math.PI / 180);
        const { physics, ground } = world(t, (x, z) => Math.max(0, -z) * slope);
        const walker = physicsWalker(physics, ground, { x: 0, z: 3, yaw: 0, pitch: 0 }, instant);
        const top = Math.max(...walk(walker, 8).map(([, y]) => y - eyeHeight));
        assert.ok(climbs ? top > 3 : top < 1, `rose ${top} m on ${degrees}°`);
        walker.dispose();
    }
});

test("solids that come with a tile stop the walker, answer rays and go with their id", t =>
{
    const trunk = { kind: "trunk", id: "a", x: 0, y: 0, z: -6, bottomRadius: 0.3, topRadius: 0.1, length: 8 };
    const stone = { kind: "stone", id: "b", x: 3, y: 0, z: -6, scale: [0.5, 0.5, 0.5], rotation: [0, 0, 0] };
    const gone = new Set();
    const { physics, releases, ground } = world(t, () => 0, { standing: solid => gone.has(solid.id) ? [] : [solid] }, [trunk, stone]);
    const ahead = () => physics.ray([0, 1, 0], [0, 0, -1], 10);
    assert.deepEqual([ahead().on, ahead().layer], [trunk, layerStatic]);
    assert.equal(physics.ray([0, 1, 0], [0, -1, 0], 10).on, "ground");
    assert.equal(physics.solid("b"), stone);
    assert.deepEqual(physics.find(solid => solid.kind === "stone"), [stone]);
    const walker = physicsWalker(physics, ground, { x: 0.02, z: 0, yaw: 0, pitch: 0 }, instant);
    const closest = Math.min(...walk(walker, 7).map(([x, , z]) => Math.hypot(x - trunk.x, z - trunk.z)));
    const reach = trunk.bottomRadius + characterShape.radius;
    assert.ok(closest > reach - 0.05 && closest < reach + 0.1, `came within ${closest} m, not ${reach} m`);
    gone.add("a");
    physics.refresh(new Set(["a"]));
    assert.equal(ahead(), undefined);
    walker.dispose();
    const beside = () => physics.ray([3, 0.2, 0], [0, 0, -1], 10);
    assert.equal(beside().on, stone);
    releases[1]();
    assert.equal(physics.solid("b"), undefined);
    assert.equal(beside(), undefined);
});

test("a game's own object layers meet only what it lists, and that can be switched", t =>
{
    const ghost = firstFreeLayer;
    const stone = { kind: "stone", x: 5, y: 0, z: -5, scale: [1, 1, 1], rotation: [0, 0, 0] };
    const build = meetings =>
    {
        const { physics } = world(t, () => 0, { layers: { count: 1, still: [ghost], meetings, of: () => ghost } }, [stone]);
        const rest = () =>
        {
            const box = physics.dropBox(5, 3, -5);
            for (let i = 0; i < 90; i++) {physics.step();}
            return box.position()[1];
        };
        return { physics, rest };
    };
    const onGround = y => Math.abs(y - 0.1) < 0.02;
    assert.ok(onGround(build([]).rest()), "met a layer it should pass through");
    const meets = [[ghost, layerMoving]];
    assert.ok(build(meets).rest() > 0.5, "fell through the stone");
    const switched = build(meets);
    switched.physics.collide(ghost, layerMoving, false);
    assert.ok(onGround(switched.rest()), "still met it once switched off");
});

test("worlds that come and go leave nothing behind", () =>
{
    const cycle = () =>
    {
        const physics = createPhysics(jolt);
        const release = physics.addTile(tile(rolling, 0, 0), []);
        const walker = physicsWalker(physics, { height: rolling, canStand: () => true }, { x: 5, z: 5, yaw: 0, pitch: 0 }, instant);
        walk(walker, 0.1);
        walker.dispose();
        physics.dispose();
        release();
    };
    const free = () => jolt.JoltInterface.prototype.sGetFreeMemory();
    for (let i = 0; i < 3; i++) {cycle();}
    const before = free();
    for (let i = 0; i < 10; i++) {cycle();}
    assert.equal(before - free(), 0, "bytes lost over ten worlds");
});
