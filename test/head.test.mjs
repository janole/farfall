import assert from "node:assert/strict";
import { test } from "node:test";

import { defaultFeel, gaitTable, stepBob, stillBob } from "../src/stillpine/gait.ts";
import { headPose, headTable, stepHead, stillHead } from "../src/stillpine/head.ts";

// The head rides the walking body on a spring, holds its gaze on a point ahead, nods, rolls, leans
// into turns and surges within each step; each part scales on its own and switches off at zero.

const feel = defaultFeel();
const off = { ...feel, bob: 0, anchor: 0, nod: 0, roll: 0, spring: 0, surge: 0 };

/**
 * Walks straight down -z at `speed` for `seconds` at `rate` frames a second, turning at `turn`
 * radians a second, with the body's eye height from `ground(t)`; returns every frame's pose.
 */
function walk({ speed = gaitTable.walkSpeed, seconds = 6, rate = 60, turn = 0, ground = () => 0, with: scales = feel, from } = {})
{
    let bob = from?.bob ?? stillBob;
    let head = from?.head ?? stillHead;
    let yaw = 0;
    const frames = [];
    for (let i = 1; i <= Math.round(seconds * rate); i++)
    {
        const dt = 1 / rate;
        yaw += turn * dt;
        bob = stepBob(bob, speed * dt, true, dt);
        head = stepHead(head, bob, { eyeY: ground(i * dt), yaw, dx: 0, dz: -speed * dt }, scales, dt);
        frames.push({ t: i * dt, bob, head, pose: headPose(head, bob, scales, 0) });
    }
    return { bob, head, frames };
}

const span = values => Math.max(...values) - Math.min(...values);

test("with every part at zero the head stays on the body's eye", () =>
{
    for (const { pose } of walk({ with: off, turn: 1 }).frames)
    {
        for (const value of Object.values(pose)) {assert.ok(Math.abs(value) < 1e-12, JSON.stringify(pose));}
    }
});

test("the gaze holds a point ahead still while the head rises, falls and sways", () =>
{
    const { frames } = walk({ with: { ...off, bob: 1, spring: 1, anchor: 1 } });
    const d = headTable.anchorDistance;
    for (const { pose } of frames.slice(120))
    {
        // Where the view's centre meets the plane `d` ahead, relative to the body's eye.
        const height = pose.up + Math.tan(pose.pitch) * d;
        const side = pose.right - Math.tan(pose.yaw) * d;
        assert.ok(Math.abs(height) < 1e-4 && Math.abs(side) < 1e-4, `the anchor moved ${height} m up, ${side} m right`);
    }
    assert.ok(span(frames.slice(120).map(frame => frame.pose.up)) > 0.03, "the head hardly travels");
});

test("each footfall knocks the head down and the stance lifts it again; it settles when the walk stops", () =>
{
    const { frames, bob, head } = walk({ with: { ...off, spring: 1 } });
    const ups = frames.slice(120).map(frame => frame.pose.up);
    assert.ok(Math.min(...ups) < -0.003 && Math.min(...ups) > -0.015, `dips ${Math.min(...ups)} m`);
    // The dip follows the landing: lowest early in the step.
    const lowest = frames.slice(120).reduce((low, frame) => (frame.pose.up < low.pose.up ? frame : low));
    const share = lowest.bob.phase % 1;
    assert.ok(share > 0.05 && share < 0.45, `lowest at ${share} of a step`);
    const stopped = walk({ speed: 0, seconds: 2, with: { ...off, spring: 1 }, from: { bob, head } });
    assert.ok(Math.abs(stopped.frames.at(-1).pose.up) < 1e-4);
});

test("a drop off a stone overshoots once and settles, and a steady climb carries the head without lag", () =>
{
    const drop = walk({ speed: 0, seconds: 1.5, with: { ...off, spring: 1 }, ground: t => (t < 0.5 ? 0 : -0.25) });
    const after = drop.frames.filter(frame => frame.t > 0.5);
    // The head lags above the new ground, then dips below it.
    const below = Math.min(...after.map(frame => frame.pose.up));
    assert.ok(below < -0.02 && below > -0.15, `overshoots by ${below} m`);
    assert.ok(Math.abs(after.at(-1).pose.up) < 0.005, `still ${after.at(-1).pose.up} m off after a second`);
    const climb = walk({ speed: 0, seconds: 3, with: { ...off, spring: 1 }, ground: t => 0.3 * t });
    assert.ok(Math.abs(climb.frames.at(-1).pose.up) < 3e-3, `lags ${climb.frames.at(-1).pose.up} m on a climb`);
});

test("the head nods and rolls with the steps and leans into a turn, a little and boundedly", () =>
{
    const straight = walk({ with: { ...off, nod: 1, roll: 1 } }).frames.slice(120);
    const nod = span(straight.map(frame => frame.pose.pitch));
    const roll = span(straight.map(frame => frame.pose.roll));
    assert.ok(Math.abs(nod - 2 * headTable.nod) < 0.002, `nods ${nod} rad`);
    assert.ok(Math.abs(roll - 2 * headTable.roll) < 0.002, `rolls ${roll} rad`);
    const left = walk({ turn: gaitTable.turnRate, with: { ...off, roll: 1 } }).frames.at(-1).head.lean;
    assert.ok(left > 0.02 && left <= headTable.leanMax, `leans ${left} rad into a left turn`);
    const right = walk({ turn: -gaitTable.turnRate, with: { ...off, roll: 1 } }).frames.at(-1).head.lean;
    assert.ok(Math.abs(left + right) < 1e-9, "a right turn is not the mirror of a left one");
    const runningLean = walk({ speed: gaitTable.runSpeed, turn: gaitTable.turnRate, with: { ...off, roll: 1 } }).frames.at(-1).head.lean;
    assert.ok(runningLean <= headTable.leanMax + 1e-9);
    const standing = walk({ speed: 0, turn: gaitTable.turnRate, with: { ...off, roll: 1 } }).frames.at(-1).head.lean;
    assert.equal(standing, 0, "turning on the spot leans");
});

test("the body is slowest over the standing leg and fastest just after a foot lands", () =>
{
    const { frames } = walk({ with: { ...off, surge: 1 } });
    const steady = frames.slice(240);
    const speeds = steady.slice(1).map((frame, i) => ({
        phase: frame.bob.phase % 1,
        speed: gaitTable.walkSpeed - (frame.pose.forwardZ - steady[i].pose.forwardZ) * 60,
    }));
    const slowest = speeds.reduce((low, sample) => (sample.speed < low.speed ? sample : low));
    const fastest = speeds.reduce((high, sample) => (sample.speed > high.speed ? sample : high));
    assert.ok(Math.abs(slowest.phase - 0.5) < 0.05, `slowest at ${slowest.phase}`);
    assert.ok(fastest.phase < 0.05 || fastest.phase > 0.95, `fastest at ${fastest.phase}`);
    const swing = (fastest.speed - slowest.speed) / 2 / gaitTable.walkSpeed;
    assert.ok(Math.abs(swing - headTable.surge) < 0.01, `the speed swings by ${swing}`);
});

test("the head moves the same at 60 and 144 frames a second, and scales with each part", () =>
{
    const at60 = walk({ seconds: 3, turn: 1 }).frames.at(-1).pose;
    const at144 = walk({ seconds: 3, turn: 1, rate: 144 }).frames.at(-1).pose;
    for (const key of Object.keys(at60)) {assert.ok(Math.abs(at60[key] - at144[key]) < 0.002, `${key}: ${at60[key]} against ${at144[key]}`);}
    const one = walk({ with: { ...off, nod: 1 } }).frames.at(-1).pose.pitch;
    const half = walk({ with: { ...off, nod: 0.5 } }).frames.at(-1).pose.pitch;
    assert.ok(Math.abs(half - one / 2) < 1e-12);
});
