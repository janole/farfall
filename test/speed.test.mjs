import assert from "node:assert/strict";
import { test } from "node:test";

import { cruiseTime, speedLimit, thrustAcceleration } from "../src/speed.ts";
import { centreDistance, desert, home } from "../src/system.ts";

// The speed limit sets how long the trip between planets takes: it must creep along the ground,
// grow smoothly with height, and bring the ship from 50 m above the home planet to 50 m above the
// desert planet in about two minutes, with thrust enough to slow down with it on arrival.

test("the speed limit starts at 250 m/s and grows smoothly with height", () =>
{
    assert.equal(speedLimit(0), 250);
    assert.equal(speedLimit(-10), 250);
    let last = speedLimit(0);
    for (let h = 1; h < 1e10; h *= 1.1)
    {
        const limit = speedLimit(h);
        assert.ok(limit > last, `the limit falls at ${h.toFixed(0)} m`);
        assert.ok(limit < last * 1.25, `the limit jumps at ${h.toFixed(0)} m`);
        last = limit;
    }
});

test("the thrust can follow the limit down when falling in at it", () =>
{
    for (let h = 1; h < 1e10; h *= 1.5)
    {
        // Falling at the limit, the limit shrinks by its slope times the speed each second.
        const slope = (speedLimit(h * 1.001) - speedLimit(h)) / (h * 0.001);
        assert.ok(thrustAcceleration(h) >= 2 * slope * speedLimit(h), `too little thrust at ${h.toFixed(0)} m`);
    }
});

test("the trip from the home planet to the desert planet takes about two minutes", () =>
{
    const gap = centreDistance(desert, home.position) - home.radius - desert.radius;
    const time = cruiseTime(50, gap, 50);
    assert.ok(time > 100 && time < 150, `the trip takes ${time.toFixed(0)} s`);
    // Halfway, the rest of the way is the fall in alone, the same however it is reckoned.
    assert.ok(Math.abs(cruiseTime(Infinity, gap / 2, 50) - cruiseTime(gap / 2, gap / 2, 50)) < 1e-9);
    assert.equal(cruiseTime(Infinity, 50, 50), 0);
});
