import assert from "node:assert/strict";
import { test } from "node:test";

import initJolt from "jolt-physics/wasm";

import { eyeHeight } from "../src/stillpine/walker.ts";
import { home } from "../src/system.ts";
import { buildPatch, facePlace, faceDirection, maxLevel, patchIndices, patchQuads, squareAt, surfaceAt } from "../src/terrain.ts";
import { drawnGround, footingCount, footingSize, footingSpacing, sampleFooting } from "../src/walking/footing.ts";
import { axesAt, fromFrame, makeFrame, toFrame, yawAlong } from "../src/walking/frame.ts";
import { makeWalk } from "../src/walking/walk.ts";

// Walking on a planet: the flat frames laid over it, the ground sampled from the triangles that are
// drawn, and a walk that goes on from frame to frame.

const jolt = await initJolt();
const { terrain } = home;
const forward = { forward: 1, strafe: 0, turn: 0, run: false };
const noLook = { yaw: 0, pitch: 0 };
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const unit = (x, y, z) => [x, y, z].map(v => v / Math.hypot(x, y, z));

/** The point on the drawn ground in a direction. */
function onGround(way)
{
    const r = terrain.radius + drawnGround(terrain)(...way).height;
    return { x: way[0] * r, y: way[1] * r, z: way[2] * r };
}

const depthAt = way => surfaceAt(terrain, ...way, terrain.finestSpacing).depth;
/** The direction some metres on from another, towards +x. */
const onwards = (way, metres) => unit(way[0] + metres / terrain.radius / Math.hypot(way[1], way[2]), way[1], way[2]);

/** The first of some scattered directions that a test holds for. */
function findWay(holds)
{
    for (let k = 0; k < 4000; k++)
    {
        const way = unit(Math.sin(k * 1.7), 0.4 + 0.5 * Math.cos(k * 0.31), Math.cos(k * 2.3));
        if (Math.abs(way[0]) < 0.5 && holds(way)) {return way;}
    }
    throw new Error("No such place.");
}

/** Gentle land without water for a kilometre and a half towards +x. */
const findLand = () => findWay(way => [0, 100, 500, 1000, 1500].every(d => depthAt(onwards(way, d)) < -5)
    && Math.abs(depthAt(way) - depthAt(onwards(way, 100))) < 10);

/** Land 25 m short of a shore towards +x. */
function findShore()
{
    const inland = findWay(way => depthAt(way) < -3 && depthAt(onwards(way, 3000)) > 0 && depthAt(onwards(way, 3000)) < 100);
    let [land, water] = [0, 3000];
    while (water - land > 0.1)
    {
        const middle = (land + water) / 2;
        if (depthAt(onwards(inland, middle)) < 0) {land = middle;}
        else {water = middle;}
    }
    return onwards(inland, land - 25);
}

test("a frame's places and the planet's go back and forth, and its height is the planet's", () =>
{
    const at = onGround(unit(0.3, 0.8, -0.5));
    const frame = makeFrame(at);
    for (const place of [[0, 0, 0], [120, 3, -75], [-900, -40, 700]])
    {
        const there = fromFrame(frame, place);
        assert.ok(Math.abs(Math.hypot(there.x, there.y, there.z) - frame.datum - place[1]) < 1e-6);
        toFrame(frame, there).forEach((v, i) => assert.ok(Math.abs(v - place[i]) < 1e-6));
        const { up, across, back } = axesAt(frame, place[0], place[2]);
        const away = unit(there.x, there.y, there.z);
        up.forEach((v, i) => assert.ok(Math.abs(v - away[i]) < 1e-12));
        assert.ok(Math.abs(yawAlong({ across, up, back }, { x: -back[0], y: -back[1], z: -back[2] })) < 1e-9);
    }
    // A metre in the frame is a metre on the ground.
    assert.ok(Math.abs(apart(fromFrame(frame, [300, 0, 0]), fromFrame(frame, [301, 0, 0])) - 1) < 1e-5);
    // The next frame carries heights and bearings on.
    const next = makeFrame(fromFrame(frame, [200, 0, 90]), frame);
    assert.equal(next.datum, frame.datum);
    const [old, now] = [axesAt(frame, 203, 95), axesAt(next, ...toFrame(next, fromFrame(frame, [203, 0, 95])).filter((_, i) => i !== 1))];
    for (const axis of ["across", "up", "back"]) {old[axis].forEach((v, i) => assert.ok(Math.abs(v - now[axis][i]) < 1e-7, `${axis} turned`));}
});

test("a direction's place on its face is faceDirection turned round", () =>
{
    for (const [face, u, v] of [[0, 0.3, -0.7], [2, -0.99, 0.01], [5, 0.5, 0.95]])
    {
        const back = facePlace(...faceDirection(face, u, v, [0, 0, 0]));
        assert.ok(back.face === face && Math.abs(back.u - u) < 1e-9 && Math.abs(back.v - v) < 1e-9);
    }
});

test("the ground to walk on is that of the drawn triangles", () =>
{
    const way = findLand();
    const { face, x, y } = squareAt(...way, maxLevel);
    const patch = buildPatch(terrain, { key: "", body: 0, face, level: maxLevel, x, y });
    const indices = patchIndices().slice(0, patchQuads * patchQuads * 6);
    const vertex = i => [0, 1, 2].map(c => patch.positions[i * 3 + c] + patch.origin[c]);
    const drawn = drawnGround(terrain);
    let checked = 0;
    for (let t = 0; t < indices.length; t += 51)
    {
        const [a, b, c] = [0, 1, 2].map(k => vertex(indices[t + k]));
        for (const [i, j, k] of [[0.2, 0.3, 0.5], [0.7, 0.1, 0.2], [0.05, 0.9, 0.05]])
        {
            const point = [0, 1, 2].map(n => a[n] * i + b[n] * j + c[n] * k);
            const height = Math.hypot(...point) - terrain.radius;
            assert.ok(Math.abs(drawn(...unit(...point)).height - height) < 0.002, `off by ${drawn(...unit(...point)).height - height} m`);
            checked++;
        }
    }
    assert.ok(checked > 300);
});

test("squares of ground meet at their edges", () =>
{
    const frame = makeFrame(onGround(findLand()));
    const [left, right] = [0, 1].map(i => sampleFooting(terrain, { id: 1, body: 0, frame, i, j: 0 }));
    const edge = footingSize / footingSpacing;
    for (let row = 0; row < footingCount; row++) {assert.equal(left.heights[row * footingCount + edge], right.heights[row * footingCount]);}
    assert.ok(left.depths.every(depth => depth < 0));
});

/** A walk whose ground comes `late` steps after it was asked for, with how to step it. */
function begin(t, at, along, solids = () => [], late = 3)
{
    const queue = [];
    const walk = makeWalk(jolt, { body: 0, gravity: home.gravity, at, ask: request => { queue.push({ request, due: late }); } });
    t.after(() => walk.dispose());
    const deliver = () =>
    {
        for (const each of queue) {each.due--;}
        while (queue[0]?.due <= 0) {walk.take(sampleFooting(terrain, queue.shift().request));}
    };
    for (let i = 0; i < 200 && !walk.ready(at); i++)
    {
        walk.prepare(at);
        deliver();
    }
    assert.ok(walk.ready(at), "the ground never came");
    walk.start(at, along, solids);
    return { walk, step: (input, seconds = 1 / 60) =>
    {
        deliver();
        walk.step(noLook, input, seconds);
        return walk.view();
    } };
}

test("a walk goes on from frame to frame without a jump", t =>
{
    const at = onGround(findLand());
    const { walk, step } = begin(t, at, { x: 1, y: 0, z: 0 });
    let last = walk.view();
    const { yaw } = walk.pose();
    const seconds = 1 / 60;
    let [furthest, sharpest] = [0, 0];
    let pace = 0;
    for (let i = 0; i < 60 * 260; i++)
    {
        const view = step({ ...forward, run: true });
        const moved = apart(view.position, last.position);
        const heading = Math.acos(Math.min(1, view.axes.back.reduce((sum, v, c) => sum + v * last.axes.back[c], 0)));
        furthest = Math.max(furthest, moved);
        sharpest = Math.max(sharpest, heading);
        if (i > 120) {pace = Math.max(pace, Math.abs(moved - 3.5 * seconds));}
        last = view;
    }
    assert.ok(walk.moves() >= 2, `moved on ${walk.moves()} times`);
    assert.ok(apart(at, last.position) > 600, `came ${apart(at, last.position)} m far`);
    // At a run a frame is 6 cm; the eye's own bob and the slope add a little.
    assert.ok(furthest < 0.085, `${furthest} m in one frame`);
    // The old and the new axes agree to a hundred thousandth of a degree.
    assert.ok(sharpest < 1e-5, `turned ${sharpest} rad in one frame`);
    assert.ok(Math.abs(walk.pose().yaw - yaw) < 1e-9);
    const { x, y, z } = last.position;
    const height = Math.hypot(x, y, z) - terrain.radius - drawnGround(terrain)(...unit(x, y, z)).height - eyeHeight;
    assert.ok(Math.abs(height) < 0.12, `ended ${height} m off the ground`);
});

test("a walk stops at the water's edge and at the parked ship", t =>
{
    const way = findShore();
    const at = onGround(way);
    const { walk, step } = begin(t, at, { x: 1, y: 0, z: 0 });
    let view;
    for (let i = 0; i < 60 * 90; i++) {view = step(forward);}
    const here = unit(view.position.x, view.position.y, view.position.z);
    const { depth } = drawnGround(terrain)(...here);
    assert.ok(depth < 0 && depth > -1, `stopped ${-depth} m above the water`);
    assert.ok(apart(at, view.position) > 5 && walk.canStand(at));

    // A box across the way, five metres ahead.
    const box = frame =>
    {
        const [x, y, z] = toFrame(frame, at);
        const { yaw } = { yaw: yawAlong(axesAt(frame, x, z), { x: 1, y: 0, z: 0 }) };
        const [cx, cz] = [x - Math.sin(yaw) * 5, z - Math.cos(yaw) * 5];
        return [{ kind: "debris", x: cx, z: cz, points: [-1, 1].flatMap(i => [-9, 9].flatMap(h => [-1, 1].map(k => [cx + i, y + h, cz + k]))) }];
    };
    const blocked = begin(t, at, { x: 1, y: 0, z: 0 }, box);
    for (let i = 0; i < 60 * 3; i++) {view = blocked.step(forward);}
    assert.ok(apart(at, view.position) < 5.5, "walked through the ship");
});
