import assert from "node:assert/strict";
import { test } from "node:test";

import { bobOffset, gaitTable, standing, stepBob, stepGait, stillBob, targetVelocity } from "../src/stillpine/gait.ts";

// The gait takes time to get going, stop and turn, moves slower sideways and backwards than
// forwards, and lifts the eye a centimetre or so per step only while the body actually walks.

const feel = { momentum: true, bob: 1, ease: true };
const forward = { forward: 1, strafe: 0, turn: 0, run: false };
const still = { forward: 0, strafe: 0, turn: 0, run: false };

/** Steps the gait facing down -z for `seconds` at `rate` frames a second; returns the gait, yaw turned and speeds. */
function hold(input, seconds, { from = standing, rate = 60, momentum = true } = {})
{
    let gait = from;
    let yaw = 0;
    const speeds = [];
    for (let i = 0; i < Math.round(seconds * rate); i++)
    {
        const step = stepGait(gait, yaw, input, 1 / rate, { ...feel, momentum });
        gait = step.gait;
        yaw += step.yaw;
        speeds.push(Math.hypot(gait.vx, gait.vz));
    }
    return { gait, yaw, speeds };
}

test("forwards, sideways and backwards each have their own speed, and only forwards runs", () =>
{
    const speed = input => Math.hypot(...targetVelocity(0, { ...still, ...input }));
    assert.equal(speed({ forward: 1 }), gaitTable.walkSpeed);
    assert.equal(speed({ forward: 1, run: true }), gaitTable.runSpeed);
    assert.equal(speed({ strafe: 1, run: true }), gaitTable.sideSpeed);
    assert.equal(speed({ forward: -1, run: true }), gaitTable.backSpeed);
    const diagonal = speed({ forward: 1, strafe: 1 });
    assert.ok(diagonal > gaitTable.sideSpeed && diagonal < gaitTable.walkSpeed);
    const [vx, vz] = targetVelocity(0, forward);
    assert.ok(Math.abs(vx) < 1e-12 && vz === -gaitTable.walkSpeed, "forward is not down -z");
});

test("a walk takes a moment to get going and a shorter one to stop", () =>
{
    const { gait, speeds } = hold(forward, 1);
    assert.ok(speeds[5] < 0.5, `already at ${speeds[5]} m/s after 0.1 s`);
    const reached = speeds.findIndex(speed => speed >= gaitTable.walkSpeed - 1e-9) / 60;
    assert.ok(Math.abs(reached - gaitTable.startTime) < 0.02, `walking pace after ${reached} s`);
    const stop = hold(still, 1, { from: gait }).speeds.findIndex(speed => speed === 0) / 60;
    assert.ok(Math.abs(stop - gaitTable.stopTime) < 0.02, `stood after ${stop} s`);
    assert.ok(stop < reached);
});

test("a run ramps up longer than a walk, and reversing passes through standing", () =>
{
    const run = hold({ ...forward, run: true }, 2).speeds.findIndex(speed => speed >= gaitTable.runSpeed - 1e-9) / 60;
    assert.ok(Math.abs(run - gaitTable.startTime - gaitTable.runUpTime) < 0.03, `running pace after ${run} s`);
    const walking = hold(forward, 1).gait;
    const back = hold({ ...still, forward: -1 }, 1, { from: walking });
    assert.ok(Math.min(...back.speeds) < 0.05, "turned round without slowing");
    assert.ok(back.gait.vz > 0, "never walked backwards");
});

test("without momentum, speeds and turns change at once", () =>
{
    const { speeds, yaw } = hold({ ...forward, turn: 1 }, 1, { momentum: false });
    assert.equal(speeds[0], gaitTable.walkSpeed);
    assert.ok(Math.abs(yaw - gaitTable.turnRate) < 1e-9);
});

test("the arrows turn at a quarter turn per second, easing in and settling quickly", () =>
{
    const turning = hold({ ...still, turn: 1 }, 1);
    assert.ok(Math.abs(turning.gait.turning - gaitTable.turnRate) < 1e-9);
    const lost = gaitTable.turnRate * gaitTable.turnUpTime / 2;
    assert.ok(Math.abs(turning.yaw - (gaitTable.turnRate - lost)) < 0.01, `turned ${turning.yaw} rad in a second`);
    const settle = hold(still, 0.5, { from: turning.gait });
    assert.equal(settle.gait.turning, 0);
    assert.ok(settle.yaw < gaitTable.turnRate * gaitTable.turnDownTime, `drifted ${settle.yaw} rad after letting go`);
    const right = hold({ ...still, turn: -1 }, 1);
    assert.ok(Math.abs(right.yaw + turning.yaw) < 1e-9, "turning right is not the mirror of left");
});

test("the gait comes out the same at 60 and 144 frames a second", () =>
{
    const at60 = hold({ ...forward, turn: 1 }, 1, { rate: 60 });
    const at144 = hold({ ...forward, turn: 1 }, 1, { rate: 144 });
    assert.ok(Math.abs(at60.yaw - at144.yaw) < 0.01);
    assert.ok(Math.abs(at60.speeds.at(-1) - at144.speeds.at(-1)) < 0.01);
});

/** Bobs at a steady ground speed for `seconds`; returns the bob and every offset. */
function stride(speed, seconds, grounded = true, from = stillBob)
{
    let bob = from;
    const offsets = [];
    for (let i = 0; i < seconds * 60; i++)
    {
        bob = stepBob(bob, speed / 60, grounded, 1 / 60);
        offsets.push(bobOffset(bob, 1));
    }
    return { bob, offsets };
}

test("the eye vaults over each step at walking cadence, swaying half as often; a run bobs more", () =>
{
    const { bob, offsets } = stride(gaitTable.walkSpeed, 10);
    const ups = offsets.slice(60).map(offset => offset.up);
    const travel = Math.max(...ups) - Math.min(...ups);
    assert.ok(travel <= 2 * gaitTable.walkBob + 1e-9 && travel > 2 * gaitTable.walkBob * 0.95, `the eye travels ${travel} m per step`);
    assert.ok(Math.abs(ups.reduce((sum, up) => sum + up, 0) / ups.length) < gaitTable.walkBob * 0.05, "walking shifts the eye on average");
    // It spends longer high over the standing leg than low at the landing.
    assert.ok(ups.filter(up => up > 0).length > ups.length * 0.52, "the step dips as long as it rises");
    assert.ok(Math.abs(bob.phase / 10 - gaitTable.walkCadence) < 0.05, `${bob.phase / 10} steps per second`);
    const crossings = ups.slice(1).filter((up, i) => up > 0 !== ups[i] > 0).length;
    const sways = offsets.slice(61).filter((offset, i) => offset.right > 0 !== offsets[i + 60].right > 0).length;
    assert.ok(Math.abs(sways * 2 - crossings) <= 2, `${crossings} bob and ${sways} sway crossings`);
    assert.ok(Math.max(...offsets.map(offset => Math.abs(offset.right))) <= gaitTable.walkSway + 1e-9);
    assert.ok(gaitTable.walkBob < gaitTable.runBob, "a walk should bob less than a run");
    const run = stride(gaitTable.runSpeed, 10);
    assert.ok(Math.abs(run.bob.phase / 10 - gaitTable.runCadence) < 0.1);
    const runUps = run.offsets.slice(60).map(offset => offset.up);
    assert.ok(Math.max(...runUps) - Math.min(...runUps) > 2 * gaitTable.runBob * 0.95);
    // A run's bob is an even sine: as long high as low.
    const high = runUps.filter(up => up > 0).length / runUps.length;
    assert.ok(Math.abs(high - 0.5) < 0.03, `a run spends ${high} of its steps high`);
});

test("the bob fades out when the body stops moving or leaves the ground, and can be scaled or switched off", () =>
{
    const walking = stride(gaitTable.walkSpeed, 2).bob;
    for (const stopped of [stride(0, 1, true, walking), stride(gaitTable.walkSpeed, 1, false, walking)])
    {
        assert.equal(stopped.bob.strength, 0, `still at ${stopped.bob.strength}`);
        assert.ok(Math.abs(stopped.offsets.at(-1).up) < 2e-4);
    }
    // A sidestep at its slower speed still bobs.
    assert.ok(stride(gaitTable.sideSpeed, 2).bob.strength > 0.7);
    assert.deepEqual(bobOffset(walking, 0), { up: 0, right: 0 });
    assert.ok(Math.abs(bobOffset(walking, 0.5).up - bobOffset(walking, 1).up / 2) < 1e-12);
    assert.deepEqual(bobOffset(stillBob, 1), { up: 0, right: 0 });
});
