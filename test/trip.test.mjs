import assert from "node:assert/strict";
import { test } from "node:test";

import { airDensity } from "../src/flight.ts";
import { speedLimit } from "../src/speed.ts";
import { createTripWatch, expectedPeak, heightShare } from "../src/trip.ts";

// When the HUD's arc of a climb or landing shows and what it says, from made-up flights.

const homeWay = { space: 150_000, air: 60_000, clouds: 2200 };
const moonWay = { space: 42_500, air: null, clouds: null };

/** Flies a watch along: `slope` is the climb as a share of the speed, `share` the speed as one of the limit. */
function setUp(way = homeWay, height = 2)
{
    const watch = createTripWatch();
    const state = { height, time: 100, view: { trip: null, word: null }, kinds: [], words: [] };
    const tick = (speed, climb, landed = false) =>
    {
        state.time += 1 / 60;
        state.height = Math.max(2, state.height + climb / 60);
        state.view = watch({ body: "Home", way, height: state.height, climb, speed, pressure: airDensity(state.height) * speed * speed, landed }, state.time);
        const { trip, word } = state.view;
        const kind = trip?.kind ?? "none";
        if (state.kinds.at(-1) !== kind) {state.kinds.push(kind);}
        if (word?.age === 0) {state.words.push(word.text);}
    };
    return {
        state,
        rest: seconds => { for (let i = 0; i < seconds * 60; i++) {tick(0, 0, true);} },
        fly: (seconds, slope, { share = 1, until = () => false } = {}) =>
        {
            for (let i = 0; i < seconds * 60 && !until(state); i++)
            {
                const speed = speedLimit(state.height) * share;
                tick(speed, slope * speed);
            }
        },
        jump: next => { state.height = next; },
        steps: () => state.view.trip?.steps.map(({ name, reached }) => reached ? name : `(${name})`),
    };
}

test("the scale runs from the ground to space and is stretched near the ground", () =>
{
    assert.equal(heightShare(0, 150_000), 0);
    assert.equal(heightShare(-5, 150_000), 0);
    assert.equal(heightShare(150_000, 150_000), 1);
    assert.equal(heightShare(900_000, 150_000), 1);
    assert.ok(heightShare(2500, 150_000) > 0.25);
    assert.ok(heightShare(20_000, 150_000) < heightShare(60_000, 150_000));
});

test("at the speed limit the pressure peaks about 20 km up", () =>
{
    assert.ok(expectedPeak > 17_000 && expectedPeak < 23_000, String(expectedPeak));
});

test("a climb from a pad to space reaches its steps in turn and fades there", () =>
{
    const { state, rest, fly, steps } = setUp();
    rest(3);
    const above = height => ({ until: ({ height: now }) => now >= height });
    fly(300, 0.9, above(6000));
    assert.deepEqual(steps(), ["Clouds", "(Max-Q)", "(Edge of the air)", "(Space)"]);
    fly(300, 0.9, above(40_000));
    assert.deepEqual(steps(), ["Clouds", "Max-Q", "(Edge of the air)", "(Space)"]);
    const peak = state.view.trip.steps[1].at;
    assert.ok(Math.abs(peak - expectedPeak) < 1500, String(peak));
    fly(300, 0.9, above(155_000));
    assert.deepEqual(steps(), ["Clouds", "Max-Q", "Edge of the air", "Space"]);
    fly(10, 0.9);
    assert.deepEqual(state.kinds, ["none", "climb", "none"]);
    assert.deepEqual(state.words, ["Liftoff"]);
});

test("a landing from space goes the other way and stays until the ship stands", () =>
{
    const { state, rest, fly, steps } = setUp(homeWay, 2_000_000);
    const below = height => ({ until: ({ height: now }) => now <= height });
    fly(300, -0.9, below(55_000));
    assert.deepEqual(steps(), ["(Approach)", "(Clouds)", "(Max-Q)", "Edge of the air"]);
    fly(300, -0.9, below(9000));
    assert.deepEqual(steps(), ["(Approach)", "(Clouds)", "Max-Q", "Edge of the air"]);
    fly(300, -0.9, { share: 0.4, ...below(1000) });
    assert.deepEqual(steps(), ["Approach", "Clouds", "Max-Q", "Edge of the air"]);
    fly(300, -0.9, { share: 0.4, ...below(2) });
    assert.equal(state.view.trip?.kind, "landing");
    rest(2);
    assert.equal(state.view.trip?.shown, 1);
    rest(2);
    assert.deepEqual(state.kinds, ["none", "landing", "none"]);
    assert.deepEqual(state.words, ["Touchdown"]);
});

test("a body without air has only space to reach, one without clouds leaves them out", () =>
{
    const moon = setUp(moonWay);
    moon.fly(300, 0.9, { until: ({ height }) => height > 20_000 });
    assert.deepEqual(moon.steps(), ["(Space)"]);
    const desert = setUp({ ...homeWay, clouds: null });
    desert.fly(300, 0.9, { until: ({ height }) => height > 5000 });
    assert.deepEqual(desert.steps(), ["(Max-Q)", "(Edge of the air)", "(Space)"]);
    const giant = setUp(null, 3000);
    giant.fly(30, 0.9);
    assert.deepEqual(giant.state.kinds, ["none"]);
});

test("level flight, hops and flights between towns stay free of the arc", () =>
{
    const { state, rest, fly } = setUp();
    rest(1);
    fly(300, 0.4, { until: ({ height }) => height > 1200 });
    fly(20, 0);
    fly(60, 0.15, { until: ({ height }) => height > 5000 });
    fly(20, 0);
    fly(300, -0.3, { until: ({ height }) => height < 5 });
    rest(1);
    assert.deepEqual(state.kinds, ["none"]);
    assert.deepEqual(state.words, ["Liftoff", "Touchdown"]);
});

test("a short dip keeps the arc, levelling off fades it, and turning back shows the landing", () =>
{
    const { state, fly } = setUp();
    fly(300, 0.9, { until: ({ height }) => height > 8000 });
    for (let i = 0; i < 5; i++)
    {
        fly(1, -0.05);
        fly(1, 0.3);
    }
    assert.deepEqual(state.kinds, ["none", "climb"]);
    // At a hover only rounding moves the ship.
    fly(6, 0.2, { share: 1e-15 });
    assert.deepEqual(state.kinds, ["none", "climb", "none"]);
    fly(300, 0.9, { until: ({ height }) => height > 40_000 });
    fly(8, -0.9);
    assert.deepEqual(state.kinds, ["none", "climb", "none", "climb", "landing"]);
});

test("slowing down for a moment is not Max-Q", () =>
{
    const { fly, steps } = setUp();
    fly(300, 0.9, { until: ({ height }) => height > 6000 });
    fly(3, 0.9, { share: 0.4 });
    assert.ok(steps().includes("(Max-Q)"));
});

test("bounces of a landing and a jump into the air have no word", () =>
{
    const { state, rest, fly, jump } = setUp();
    rest(1);
    for (let i = 0; i < 3; i++)
    {
        fly(300, 0.05, { until: ({ height }) => height > 4 });
        fly(300, -0.05, { until: ({ height }) => height <= 2 });
        rest(0.2);
    }
    jump(1000);
    fly(1, 0.1);
    assert.deepEqual(state.words, []);
});
