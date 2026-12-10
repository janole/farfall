import assert from "node:assert/strict";
import { test } from "node:test";

import { attitude, clockTime, closingSpeed, distanceReading, horizonShare, speedReading, tapeStep } from "../src/readings.ts";

// What the HUD reads must match the flight model's axes: forward -z, up +y, right +x, with the
// bank positive to the right and the heading clockwise from the planet's north.

const degree = Math.PI / 180;
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
const vec = (x, y, z) => ({ x, y, z });
const up = vec(0, 1, 0);
const north = vec(0, 0, -1);

test("level flight north reads zero pitch, bank and heading", () =>
{
    const { pitch, bank, heading } = attitude(vec(0, 0, -1), vec(1, 0, 0), up, up, north);
    close(pitch, 0);
    close(bank, 0);
    close(heading, 0);
});

test("a right bank is positive and a raised nose is positive pitch", () =>
{
    const a = 30 * degree;
    const banked = attitude(vec(0, 0, -1), vec(Math.cos(a), -Math.sin(a), 0), vec(Math.sin(a), Math.cos(a), 0), up, north);
    close(banked.bank, a);
    const climbing = attitude(vec(0, Math.sin(a), -Math.cos(a)), vec(1, 0, 0), vec(0, Math.cos(a), Math.sin(a)), up, north);
    close(climbing.pitch, a);
    close(climbing.bank, 0);
});

test("the heading grows clockwise, also with a leaning spin axis", () =>
{
    const leaning = vec(0, Math.sin(0.7), -Math.cos(0.7));
    for (const axis of [north, leaning])
    {
        close(attitude(vec(1, 0, 0), vec(0, 0, 1), up, up, axis).heading, 90 * degree);
        close(attitude(vec(0, 0, 1), vec(-1, 0, 0), up, up, axis).heading, 180 * degree);
        close(attitude(vec(-1, 0, 0), vec(0, 0, -1), up, up, axis).heading, 270 * degree);
    }
});

test("closing speed counts only the way towards the point", () =>
{
    close(closingSpeed(vec(0, 0, 0), vec(3, 4, 0), vec(10, 0, 0)), 3);
    close(closingSpeed(vec(0, 0, 0), vec(3, 4, 0), vec(-10, 0, 0)), -3);
    close(closingSpeed(vec(1, 1, 1), vec(3, 4, 0), vec(1, 1, 1)), 0);
});

test("the horizon is full at 40 km over the home planet and gone in space", () =>
{
    assert.equal(horizonShare(40 / 600), 1);
    assert.equal(horizonShare(2000 / 600), 0);
});

test("a tape's step is 1, 2 or 5 times a power of ten and follows the value", () =>
{
    assert.equal(tapeStep(0, 10), 10);
    for (let value = 1; value < 1e12; value *= 1.07)
    {
        const step = tapeStep(value, 10);
        const digit = step / 10 ** Math.floor(Math.log10(step) + 1e-9);
        assert.ok([1, 2, 5].some(d => Math.abs(d - digit) < 1e-6), `step ${step} at ${value}`);
        assert.ok(step >= 10 && step >= value / 8 && step <= Math.max(10, value / 8 * 2.5 + 1e-6), `step ${step} at ${value}`);
    }
});

test("readings stay short in every unit", () =>
{
    assert.deepEqual(distanceReading(-0.4), { value: "0", unit: "m", size: 1 });
    assert.deepEqual(distanceReading(9999), { value: "9999", unit: "m", size: 1 });
    assert.deepEqual(distanceReading(40_000), { value: "40.0", unit: "km", size: 1000 });
    assert.deepEqual(speedReading(600_000), { value: "600", unit: "km/s", size: 1000 });
    assert.deepEqual(distanceReading(2.97e9), { value: "2.97", unit: "M km", size: 1e9 });
    assert.equal(clockTime(123.4), "2:03");
    assert.equal(clockTime(59.7), "1:00");
    assert.equal(clockTime(3723), "1:02:03");
});
